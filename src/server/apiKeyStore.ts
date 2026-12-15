/**
 * Server-only Personal API Keys (BL-030, spec §5.7) and LINE AutoCut Service Keys (BL-031, spec §5.12).
 * Keys are stored only as SHA-256 hashes in Firestore (`apiKeys/{id}` + `apiKeyHashes/{hash}`),
 * which are default-denied to clients in `firestore.rules`.
 */
import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getBangkokDayKey } from './botArchiveUtils.ts';
import {
  ALL_NATURAL_VOICE_TAGS,
  validateNaturalVoiceTags,
  type NaturalVoiceTag,
} from './naturalVoice.ts';

export type ApiKeyKind = 'personal' | 'service';

export const PERSONAL_KEY_PREFIX = 'vxk_';
export const SERVICE_KEY_PREFIX = 'vxs_';
export const DEFAULT_SERVICE_DAILY_CAP_THB = 500;
export const MAX_ACTIVE_PERSONAL_KEYS = 20;
export const MAX_ACTIVE_SERVICE_KEYS = 20;

const COLLECTION_KEYS = 'apiKeys';
const COLLECTION_HASHES = 'apiKeyHashes';
const COLLECTION_DAILY_USAGE = 'apiKeyDailyUsage';
const COLLECTION_COUNTERS = 'apiKeyCounters';
const SERVICE_COUNTER_DOC_ID = 'service_global';
const personalCounterDocId = (ownerUid: string) => `personal_${ownerUid}`;
const SAFE_KEY_ID = /^key_[a-zA-Z0-9_-]{8,64}$/;
const ON_BEHALF_OF_RE = /^line:([a-zA-Z0-9_-]{1,120})$/;

export interface ApiKeyRecord {
  id: string;
  kind: ApiKeyKind;
  name: string;
  prefix: string;
  keyHash: string;
  ownerUid: string;
  ownerEmail: string;
  createdAtMs: number;
  lastUsedAtMs: number | null;
  revokedAtMs: number | null;
  /** Personal key optional daily credit cap (null = unlimited). */
  dailyCreditLimit: number | null;
  dayKey: string;
  dayCreditsUsed: number;
  /** Service key daily cost cap in THB (default 500). */
  dailyCostCapThb: number;
  dayCostThb: number;
  dayCalls: number;
  monthKey: string;
  monthCostThb: number;
  monthCalls: number;
  alert80DayKey: string | null;
  /** Default allowed vocal tags for this key (omitted on legacy keys -> treated as all four). */
  naturalVoiceTags?: NaturalVoiceTag[];
}

export interface PublicApiKey {
  id: string;
  kind: ApiKeyKind;
  name: string;
  prefix: string;
  createdAtMs: number;
  lastUsedAtMs: number | null;
  revokedAtMs: number | null;
  dailyCreditLimit: number | null;
  dayCreditsUsed: number;
  dailyCostCapThb: number;
  dayCostThb: number;
  dayCalls: number;
  monthKey: string;
  monthCostThb: number;
  monthCalls: number;
  dayCostPct: number;
  alert80: boolean;
  naturalVoiceTags: NaturalVoiceTag[];
}

export interface ParsedOnBehalfOf {
  raw: string;
  provider: 'line';
  endUserId: string;
  /** Safe virtual ownerUid used in voice registry, consent storage, and bot history isolation. */
  ownerUid: string;
}

export class KeyInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyInputError';
  }
}

export class KeyDailyLimitError extends Error {
  constructor(
    readonly limit: number,
    readonly used: number,
    readonly required: number,
  ) {
    super(`Daily credit limit for this API key reached (${used}/${limit} credits used today; need ${required}).`);
    this.name = 'KeyDailyLimitError';
  }
}

export class ServiceKeyCapError extends Error {
  constructor(
    readonly capThb: number,
    readonly usedThb: number,
  ) {
    super(`Daily cost cap for this service key reached (฿${usedThb.toFixed(2)} / ฿${capThb.toFixed(2)}).`);
    this.name = 'ServiceKeyCapError';
  }
}

export class KeyDailyRequestLimitError extends Error {
  constructor(
    readonly limit: number,
    readonly used: number,
    readonly scope: 'key' | 'user',
  ) {
    super(
      scope === 'user'
        ? `Daily API key request cap for your account reached (${used}/${limit} requests today). Resets at midnight Thai time.`
        : `Daily request cap for this API key reached (${used}/${limit} requests today). Resets at midnight Thai time.`,
    );
    this.name = 'KeyDailyRequestLimitError';
  }
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim(), 'utf8').digest('hex');
}

export function isManagedApiKeyFormat(rawKey: string | null | undefined): boolean {
  if (typeof rawKey !== 'string') return false;
  const k = rawKey.trim();
  return (k.startsWith(PERSONAL_KEY_PREFIX) || k.startsWith(SERVICE_KEY_PREFIX)) && k.length >= 24;
}

export function generateApiKeySecret(kind: ApiKeyKind): { secret: string; prefix: string; hash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const secret = `${kind === 'service' ? SERVICE_KEY_PREFIX : PERSONAL_KEY_PREFIX}${token}`;
  return {
    secret,
    prefix: secret.slice(0, 12),
    hash: hashApiKey(secret),
  };
}

/**
 * Validates `X-On-Behalf-Of` header (spec §5.7, §5.12).
 * Accepts `line:<userId>` where `<userId>` is alphanumeric / `_` / `-` (1–120 chars).
 */
export function parseOnBehalfOf(rawHeader: string | string[] | undefined | null): ParsedOnBehalfOf | null {
  if (!rawHeader) return null;
  const raw = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader).trim();
  const m = raw.match(ON_BEHALF_OF_RE);
  if (!m) return null;
  const endUserId = m[1];
  return {
    raw,
    provider: 'line',
    endUserId,
    ownerUid: `obo_line_${endUserId}`,
  };
}

function getBangkokMonthKey(nowMs: number = Date.now()): string {
  return getBangkokDayKey(nowMs).slice(0, 7);
}

function normalizeName(raw: unknown): string {
  if (typeof raw !== 'string') throw new KeyInputError('Key name is required.');
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length < 1 || clean.length > 80) {
    throw new KeyInputError('Key name must be 1–80 characters.');
  }
  return clean;
}

function normalizeDailyCreditLimit(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100_000_000) {
    throw new KeyInputError('Daily credit limit must be a whole number ≥ 1 (or empty for unlimited).');
  }
  return n;
}

function normalizeDailyCostCapThb(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_SERVICE_DAILY_CAP_THB;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1 || n > 1_000_000) {
    throw new KeyInputError('Daily cost cap (THB) must be a number between 1 and 1,000,000.');
  }
  return Math.round(n * 100) / 100;
}

function normalizeKeyNaturalVoiceTags(raw: unknown, required = false): NaturalVoiceTag[] {
  if (required && raw === undefined) {
    throw new KeyInputError('Field "naturalVoiceTags" is required.');
  }
  const checked = validateNaturalVoiceTags(raw);
  if (!checked.ok) {
    throw new KeyInputError(checked.error);
  }
  return checked.tags;
}

export function publicApiKey(rec: ApiKeyRecord, nowMs: number = Date.now()): PublicApiKey {
  const today = getBangkokDayKey(nowMs);
  const thisMonth = getBangkokMonthKey(nowMs);
  const sameDay = rec.dayKey === today;
  const sameMonth = rec.monthKey === thisMonth;
  const dayCreditsUsed = sameDay ? Math.max(0, Math.round(rec.dayCreditsUsed || 0)) : 0;
  const dayCostThb = sameDay ? Math.max(0, Number(rec.dayCostThb) || 0) : 0;
  const dayCalls = sameDay ? Math.max(0, Math.round(rec.dayCalls || 0)) : 0;
  const monthCostThb = sameMonth ? Math.max(0, Number(rec.monthCostThb) || 0) : 0;
  const monthCalls = sameMonth ? Math.max(0, Math.round(rec.monthCalls || 0)) : 0;
  const cap = rec.dailyCostCapThb > 0 ? rec.dailyCostCapThb : 0;
  const dayCostPct = cap > 0 ? Math.round((dayCostThb / cap) * 1000) / 10 : 0;
  const alert80 = rec.kind === 'service' && cap > 0 && dayCostThb >= cap * 0.8;

  return {
    id: rec.id,
    kind: rec.kind,
    name: rec.name,
    prefix: rec.prefix,
    createdAtMs: rec.createdAtMs,
    lastUsedAtMs: rec.lastUsedAtMs,
    revokedAtMs: rec.revokedAtMs,
    dailyCreditLimit: rec.dailyCreditLimit,
    dayCreditsUsed,
    dailyCostCapThb: cap,
    dayCostThb,
    dayCalls,
    monthKey: thisMonth,
    monthCostThb,
    monthCalls,
    dayCostPct,
    alert80,
    naturalVoiceTags: rec.naturalVoiceTags ? [...rec.naturalVoiceTags] : [...ALL_NATURAL_VOICE_TAGS],
  };
}

export interface ApiKeyStore {
  createPersonalKey(input: {
    ownerUid: string;
    ownerEmail: string;
    name: string;
    dailyCreditLimit?: number | null;
    naturalVoiceTags?: NaturalVoiceTag[];
    nowMs?: number;
  }): Promise<{ key: PublicApiKey; secret: string }>;
  createServiceKey(input: {
    ownerUid: string;
    ownerEmail: string;
    name: string;
    dailyCostCapThb?: number;
    naturalVoiceTags?: NaturalVoiceTag[];
    nowMs?: number;
  }): Promise<{ key: PublicApiKey; secret: string }>;
  listPersonalKeys(ownerUid: string, nowMs?: number): Promise<PublicApiKey[]>;
  listServiceKeys(nowMs?: number): Promise<PublicApiKey[]>;
  updatePersonalKeyTags(
    keyId: string,
    requester: { uid: string; isOwner: boolean },
    naturalVoiceTags: unknown,
    nowMs?: number,
  ): Promise<PublicApiKey | null>;
  revokeKey(
    keyId: string,
    requester: { uid: string; isOwner: boolean; expectedKind?: ApiKeyKind },
    nowMs?: number,
  ): Promise<boolean>;
  /** Permanently deletes all personal API keys owned by `ownerUid` (never touches service keys). */
  deletePersonalKeysForUser(ownerUid: string): Promise<number>;
  updateServiceKeyCap(keyId: string, dailyCostCapThb: number, nowMs?: number): Promise<PublicApiKey>;
  updateServiceKey(
    keyId: string,
    patch: { dailyCostCapThb?: number; naturalVoiceTags?: unknown },
    nowMs?: number,
  ): Promise<PublicApiKey>;
  verifyKey(rawKey: string, nowMs?: number): Promise<ApiKeyRecord | null>;
  reserveDailyCredits(keyId: string, credits: number, nowMs?: number): Promise<{ dayKey: string; dayCreditsUsed: number }>;
  releaseDailyCredits(keyId: string, credits: number, dayKey: string): Promise<void>;
  /**
   * Atomically enforces and increments the per-key AND per-owner-uid daily request counter
   * for paying personal API keys (SEC-002). Resets at midnight Thai time (UTC+7).
   */
  consumePersonalKeyDailyRequest(
    keyId: string,
    ownerUid: string,
    dailyLimit: number,
    nowMs?: number,
  ): Promise<{ dayKey: string; keyDayCalls: number; ownerDayCalls: number }>;
  checkServiceKeyCap(keyId: string, nowMs?: number): Promise<void>;
  recordServiceKeyCost(
    keyId: string,
    costThb: number,
    nowMs?: number,
  ): Promise<{ dayCostThb: number; dailyCostCapThb: number; crossed80: boolean }>;
}

function newKeyId(): string {
  return `key_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function fromDoc(data: Record<string, unknown>): ApiKeyRecord {
  let naturalVoiceTags: NaturalVoiceTag[] | undefined;
  if (Array.isArray(data.naturalVoiceTags)) {
    const checked = validateNaturalVoiceTags(data.naturalVoiceTags);
    if (checked.ok) naturalVoiceTags = checked.tags;
  }
  return {
    id: String(data.id ?? ''),
    kind: data.kind === 'service' ? 'service' : 'personal',
    name: String(data.name ?? ''),
    prefix: String(data.prefix ?? ''),
    keyHash: String(data.keyHash ?? ''),
    ownerUid: String(data.ownerUid ?? ''),
    ownerEmail: String(data.ownerEmail ?? ''),
    createdAtMs: Number(data.createdAtMs) || 0,
    lastUsedAtMs: typeof data.lastUsedAtMs === 'number' ? data.lastUsedAtMs : null,
    revokedAtMs: typeof data.revokedAtMs === 'number' ? data.revokedAtMs : null,
    dailyCreditLimit: typeof data.dailyCreditLimit === 'number' ? data.dailyCreditLimit : null,
    dayKey: typeof data.dayKey === 'string' ? data.dayKey : '',
    dayCreditsUsed: Number(data.dayCreditsUsed) || 0,
    dailyCostCapThb: Number(data.dailyCostCapThb) || 0,
    dayCostThb: Number(data.dayCostThb) || 0,
    dayCalls: Number(data.dayCalls) || 0,
    monthKey: typeof data.monthKey === 'string' ? data.monthKey : '',
    monthCostThb: Number(data.monthCostThb) || 0,
    monthCalls: Number(data.monthCalls) || 0,
    alert80DayKey: typeof data.alert80DayKey === 'string' ? data.alert80DayKey : null,
    ...(naturalVoiceTags !== undefined ? { naturalVoiceTags } : {}),
  };
}

export function createMemoryApiKeyStore(): ApiKeyStore {
  const byId = new Map<string, ApiKeyRecord>();
  const byHash = new Map<string, string>();
  const ownerDailyUsage = new Map<string, { dayKey: string; dayCalls: number }>();

  return {
    async createPersonalKey(input) {
      const nowMs = input.nowMs ?? Date.now();
      const name = normalizeName(input.name);
      const dailyCreditLimit = normalizeDailyCreditLimit(input.dailyCreditLimit);
      const naturalVoiceTags = normalizeKeyNaturalVoiceTags(input.naturalVoiceTags);
      const activeCount = [...byId.values()].filter(
        (k) => k.kind === 'personal' && k.ownerUid === input.ownerUid && !k.revokedAtMs,
      ).length;
      if (activeCount >= MAX_ACTIVE_PERSONAL_KEYS) {
        throw new KeyInputError(`Active API key limit reached (${MAX_ACTIVE_PERSONAL_KEYS}). Revoke an unused key first.`);
      }
      const { secret, prefix, hash } = generateApiKeySecret('personal');
      const rec: ApiKeyRecord = {
        id: newKeyId(),
        kind: 'personal',
        name,
        prefix,
        keyHash: hash,
        ownerUid: input.ownerUid,
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        createdAtMs: nowMs,
        lastUsedAtMs: null,
        revokedAtMs: null,
        dailyCreditLimit,
        dayKey: getBangkokDayKey(nowMs),
        dayCreditsUsed: 0,
        dailyCostCapThb: 0,
        dayCostThb: 0,
        dayCalls: 0,
        monthKey: getBangkokMonthKey(nowMs),
        monthCostThb: 0,
        monthCalls: 0,
        alert80DayKey: null,
        naturalVoiceTags,
      };
      byId.set(rec.id, rec);
      byHash.set(hash, rec.id);
      return { key: publicApiKey(rec, nowMs), secret };
    },

    async createServiceKey(input) {
      const nowMs = input.nowMs ?? Date.now();
      const name = normalizeName(input.name);
      const dailyCostCapThb = normalizeDailyCostCapThb(input.dailyCostCapThb);
      const naturalVoiceTags = normalizeKeyNaturalVoiceTags(input.naturalVoiceTags);
      const activeCount = [...byId.values()].filter((k) => k.kind === 'service' && !k.revokedAtMs).length;
      if (activeCount >= MAX_ACTIVE_SERVICE_KEYS) {
        throw new KeyInputError(`Active service key limit reached (${MAX_ACTIVE_SERVICE_KEYS}). Revoke an unused key first.`);
      }
      const { secret, prefix, hash } = generateApiKeySecret('service');
      const rec: ApiKeyRecord = {
        id: newKeyId(),
        kind: 'service',
        name,
        prefix,
        keyHash: hash,
        ownerUid: input.ownerUid,
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        createdAtMs: nowMs,
        lastUsedAtMs: null,
        revokedAtMs: null,
        dailyCreditLimit: null,
        dayKey: getBangkokDayKey(nowMs),
        dayCreditsUsed: 0,
        dailyCostCapThb,
        dayCostThb: 0,
        dayCalls: 0,
        monthKey: getBangkokMonthKey(nowMs),
        monthCostThb: 0,
        monthCalls: 0,
        alert80DayKey: null,
        naturalVoiceTags,
      };
      byId.set(rec.id, rec);
      byHash.set(hash, rec.id);
      return { key: publicApiKey(rec, nowMs), secret };
    },

    async listPersonalKeys(ownerUid, nowMs = Date.now()) {
      return [...byId.values()]
        .filter((k) => k.kind === 'personal' && k.ownerUid === ownerUid)
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map((k) => publicApiKey(k, nowMs));
    },

    async listServiceKeys(nowMs = Date.now()) {
      return [...byId.values()]
        .filter((k) => k.kind === 'service')
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map((k) => publicApiKey(k, nowMs));
    },

    async updatePersonalKeyTags(keyId, requester, naturalVoiceTags, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) return null;
      const rec = byId.get(keyId);
      if (!rec || rec.kind !== 'personal') return null;
      if (rec.ownerUid !== requester.uid && !requester.isOwner) return null;
      if (rec.revokedAtMs !== null) throw new KeyInputError('Cannot update a revoked API key.');
      const tags = normalizeKeyNaturalVoiceTags(naturalVoiceTags, true);
      rec.naturalVoiceTags = tags;
      return publicApiKey(rec, nowMs);
    },

    async revokeKey(keyId, requester, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) return false;
      const rec = byId.get(keyId);
      if (!rec) return false;
      if (requester.expectedKind && rec.kind !== requester.expectedKind) return false;
      if (rec.kind === 'service' && !requester.isOwner) return false;
      if (rec.kind === 'personal' && rec.ownerUid !== requester.uid && !requester.isOwner) return false;
      if (!rec.revokedAtMs) rec.revokedAtMs = nowMs;
      return true;
    },

    async deletePersonalKeysForUser(ownerUid) {
      let deleted = 0;
      for (const [id, rec] of byId.entries()) {
        if (rec.kind !== 'personal' || rec.ownerUid !== ownerUid) continue;
        byId.delete(id);
        byHash.delete(rec.keyHash);
        deleted += 1;
      }
      return deleted;
    },

    async updateServiceKeyCap(keyId, dailyCostCapThb, nowMs = Date.now()) {
      return this.updateServiceKey(keyId, { dailyCostCapThb }, nowMs);
    },

    async updateServiceKey(keyId, patch, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) throw new KeyInputError('Invalid service key id.');
      const hasCap = patch.dailyCostCapThb !== undefined;
      const hasTags = patch.naturalVoiceTags !== undefined;
      if (!hasCap && !hasTags) {
        throw new KeyInputError('At least one of dailyCostCapThb or naturalVoiceTags is required.');
      }
      const cap = hasCap ? normalizeDailyCostCapThb(patch.dailyCostCapThb) : undefined;
      const tags = hasTags ? normalizeKeyNaturalVoiceTags(patch.naturalVoiceTags, true) : undefined;
      const rec = byId.get(keyId);
      if (!rec || rec.kind !== 'service') throw new KeyInputError('Service key not found.');
      if (cap !== undefined) rec.dailyCostCapThb = cap;
      if (tags !== undefined) rec.naturalVoiceTags = tags;
      return publicApiKey(rec, nowMs);
    },

    async verifyKey(rawKey, nowMs = Date.now()) {
      if (!isManagedApiKeyFormat(rawKey)) return null;
      const hash = hashApiKey(rawKey);
      const id = byHash.get(hash);
      if (!id) return null;
      const rec = byId.get(id);
      if (!rec || rec.revokedAtMs !== null) return null;
      rec.lastUsedAtMs = nowMs;
      return { ...rec };
    },

    async reserveDailyCredits(keyId, credits, nowMs = Date.now()) {
      const rec = byId.get(keyId);
      if (!rec || rec.revokedAtMs !== null) throw new KeyInputError('API key not found or revoked.');
      const today = getBangkokDayKey(nowMs);
      const used = rec.dayKey === today ? rec.dayCreditsUsed : 0;
      const amount = Math.max(0, Math.round(credits));
      if (rec.dailyCreditLimit !== null && used + amount > rec.dailyCreditLimit) {
        throw new KeyDailyLimitError(rec.dailyCreditLimit, used, amount);
      }
      rec.dayKey = today;
      rec.dayCreditsUsed = used + amount;
      return { dayKey: today, dayCreditsUsed: rec.dayCreditsUsed };
    },

    async releaseDailyCredits(keyId, credits, dayKey) {
      const rec = byId.get(keyId);
      if (!rec || rec.dayKey !== dayKey) return;
      rec.dayCreditsUsed = Math.max(0, rec.dayCreditsUsed - Math.max(0, Math.round(credits)));
    },

    async consumePersonalKeyDailyRequest(keyId, ownerUid, dailyLimit, nowMs = Date.now()) {
      const rec = byId.get(keyId);
      if (!rec || rec.kind !== 'personal' || rec.revokedAtMs !== null) {
        throw new KeyInputError('API key not found or revoked.');
      }
      const limit = Math.max(0, Math.floor(dailyLimit));
      const today = getBangkokDayKey(nowMs);
      const sameKeyDay = rec.dayKey === today;
      const keyUsed = sameKeyDay ? rec.dayCalls : 0;
      const ownerRec = ownerDailyUsage.get(ownerUid);
      const ownerUsed = ownerRec && ownerRec.dayKey === today ? ownerRec.dayCalls : 0;

      if (keyUsed >= limit) {
        throw new KeyDailyRequestLimitError(limit, keyUsed, 'key');
      }
      if (ownerUsed >= limit) {
        throw new KeyDailyRequestLimitError(limit, ownerUsed, 'user');
      }

      if (!sameKeyDay) {
        rec.dayKey = today;
        rec.dayCreditsUsed = 0;
      }
      rec.dayCalls = keyUsed + 1;
      ownerDailyUsage.set(ownerUid, { dayKey: today, dayCalls: ownerUsed + 1 });
      return { dayKey: today, keyDayCalls: rec.dayCalls, ownerDayCalls: ownerUsed + 1 };
    },

    /**
     * Soft daily THB safety cap for owner-operated service keys (e.g. LINE AutoCut).
     * SEC-014 note: actual Gemini token cost is only known after synthesis, so concurrent requests
     * arriving right before the ฿500/day cap can overshoot slightly by the in-flight burst.
     * This is acceptable because service keys are owner-only, bounded by `botPaidLimiter` (20 req/min,
     * typically ฿0.03–฿0.50/req), do not debit user wallets, and `recordServiceKeyCost` persists
     * actual spend atomically inside a Firestore transaction.
     */
    async checkServiceKeyCap(keyId, nowMs = Date.now()) {
      const rec = byId.get(keyId);
      if (!rec || rec.kind !== 'service' || rec.revokedAtMs !== null) {
        throw new KeyInputError('Service key not found or revoked.');
      }
      const today = getBangkokDayKey(nowMs);
      const used = rec.dayKey === today ? rec.dayCostThb : 0;
      if (used >= rec.dailyCostCapThb) {
        throw new ServiceKeyCapError(rec.dailyCostCapThb, used);
      }
    },

    async recordServiceKeyCost(keyId, costThb, nowMs = Date.now()) {
      const rec = byId.get(keyId);
      if (!rec || rec.kind !== 'service') {
        throw new KeyInputError('Service key not found.');
      }
      const add = Math.max(0, Number(costThb) || 0);
      const today = getBangkokDayKey(nowMs);
      const thisMonth = getBangkokMonthKey(nowMs);
      const nextDayCost = (rec.dayKey === today ? rec.dayCostThb : 0) + add;
      const nextDayCalls = (rec.dayKey === today ? rec.dayCalls : 0) + 1;
      const nextMonthCost = (rec.monthKey === thisMonth ? rec.monthCostThb : 0) + add;
      const nextMonthCalls = (rec.monthKey === thisMonth ? rec.monthCalls : 0) + 1;
      const reached80 = rec.dailyCostCapThb > 0 && nextDayCost >= rec.dailyCostCapThb * 0.8;
      const crossed80 = reached80 && rec.alert80DayKey !== today;

      rec.dayKey = today;
      rec.dayCostThb = nextDayCost;
      rec.dayCalls = nextDayCalls;
      rec.monthKey = thisMonth;
      rec.monthCostThb = nextMonthCost;
      rec.monthCalls = nextMonthCalls;
      if (crossed80) rec.alert80DayKey = today;

      return { dayCostThb: nextDayCost, dailyCostCapThb: rec.dailyCostCapThb, crossed80 };
    },
  };
}

export const DEFAULT_NEGATIVE_KEY_CACHE_TTL_MS = 10_000;
export const DEFAULT_NEGATIVE_KEY_CACHE_MAX_ENTRIES = 2_000;

export interface FirestoreApiKeyStoreOptions {
  negativeCacheTtlMs?: number;
  negativeCacheMaxEntries?: number;
}

export function createFirestoreApiKeyStore(
  db: Firestore,
  opts?: FirestoreApiKeyStoreOptions,
): ApiKeyStore {
  const keysCol = db.collection(COLLECTION_KEYS);
  const hashesCol = db.collection(COLLECTION_HASHES);
  const dailyUsageCol = db.collection(COLLECTION_DAILY_USAGE);
  const countersCol = db.collection(COLLECTION_COUNTERS);
  const negativeCacheTtlMs = Math.max(0, opts?.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_KEY_CACHE_TTL_MS);
  const negativeCacheMaxEntries = Math.max(1, opts?.negativeCacheMaxEntries ?? DEFAULT_NEGATIVE_KEY_CACHE_MAX_ENTRIES);
  const negativeCache = new Map<string, number>();

  function isNegativeCached(hash: string, nowMs: number): boolean {
    if (negativeCacheTtlMs <= 0) return false;
    const expiresAt = negativeCache.get(hash);
    if (expiresAt === undefined) return false;
    if (expiresAt > nowMs) return true;
    negativeCache.delete(hash);
    return false;
  }

  function rememberNegative(hash: string, nowMs: number): void {
    if (negativeCacheTtlMs <= 0) return;
    if (negativeCache.has(hash)) negativeCache.delete(hash);
    if (negativeCache.size >= negativeCacheMaxEntries) {
      for (const [k, exp] of negativeCache.entries()) {
        if (exp <= nowMs) negativeCache.delete(k);
        if (negativeCache.size < negativeCacheMaxEntries) break;
      }
      while (negativeCache.size >= negativeCacheMaxEntries) {
        const oldest = negativeCache.keys().next().value;
        if (oldest === undefined) break;
        negativeCache.delete(oldest);
      }
    }
    negativeCache.set(hash, nowMs + negativeCacheTtlMs);
  }

  return {
    async createPersonalKey(input) {
      const nowMs = input.nowMs ?? Date.now();
      const name = normalizeName(input.name);
      const dailyCreditLimit = normalizeDailyCreditLimit(input.dailyCreditLimit);
      const naturalVoiceTags = normalizeKeyNaturalVoiceTags(input.naturalVoiceTags);
      const { secret, prefix, hash } = generateApiKeySecret('personal');
      const rec: ApiKeyRecord = {
        id: newKeyId(),
        kind: 'personal',
        name,
        prefix,
        keyHash: hash,
        ownerUid: input.ownerUid,
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        createdAtMs: nowMs,
        lastUsedAtMs: null,
        revokedAtMs: null,
        dailyCreditLimit,
        dayKey: getBangkokDayKey(nowMs),
        dayCreditsUsed: 0,
        dailyCostCapThb: 0,
        dayCostThb: 0,
        dayCalls: 0,
        monthKey: getBangkokMonthKey(nowMs),
        monthCostThb: 0,
        monthCalls: 0,
        alert80DayKey: null,
        naturalVoiceTags,
      };
      const counterRef = countersCol.doc(personalCounterDocId(input.ownerUid));
      await db.runTransaction(async (tx) => {
        const counterSnap = await tx.get(counterRef);
        let activeCount: number;
        if (counterSnap.exists) {
          activeCount = Math.max(0, Number(counterSnap.get('activeCount') ?? 0));
        } else {
          const existing = await tx.get(keysCol.where('ownerUid', '==', input.ownerUid));
          activeCount = existing.docs
            .map((d) => fromDoc(d.data() as Record<string, unknown>))
            .filter((k) => k.kind === 'personal' && !k.revokedAtMs).length;
        }
        if (activeCount >= MAX_ACTIVE_PERSONAL_KEYS) {
          throw new KeyInputError(`Active API key limit reached (${MAX_ACTIVE_PERSONAL_KEYS}). Revoke an unused key first.`);
        }
        tx.set(counterRef, { activeCount: activeCount + 1, updatedAtMs: nowMs }, { merge: true });
        tx.create(keysCol.doc(rec.id), rec);
        tx.create(hashesCol.doc(hash), { keyId: rec.id, createdAtMs: nowMs });
      });
      return { key: publicApiKey(rec, nowMs), secret };
    },

    async createServiceKey(input) {
      const nowMs = input.nowMs ?? Date.now();
      const name = normalizeName(input.name);
      const dailyCostCapThb = normalizeDailyCostCapThb(input.dailyCostCapThb);
      const naturalVoiceTags = normalizeKeyNaturalVoiceTags(input.naturalVoiceTags);
      const { secret, prefix, hash } = generateApiKeySecret('service');
      const rec: ApiKeyRecord = {
        id: newKeyId(),
        kind: 'service',
        name,
        prefix,
        keyHash: hash,
        ownerUid: input.ownerUid,
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        createdAtMs: nowMs,
        lastUsedAtMs: null,
        revokedAtMs: null,
        dailyCreditLimit: null,
        dayKey: getBangkokDayKey(nowMs),
        dayCreditsUsed: 0,
        dailyCostCapThb,
        dayCostThb: 0,
        dayCalls: 0,
        monthKey: getBangkokMonthKey(nowMs),
        monthCostThb: 0,
        monthCalls: 0,
        alert80DayKey: null,
        naturalVoiceTags,
      };
      const counterRef = countersCol.doc(SERVICE_COUNTER_DOC_ID);
      await db.runTransaction(async (tx) => {
        const counterSnap = await tx.get(counterRef);
        let activeCount: number;
        if (counterSnap.exists) {
          activeCount = Math.max(0, Number(counterSnap.get('activeCount') ?? 0));
        } else {
          const existing = await tx.get(keysCol.where('kind', '==', 'service'));
          activeCount = existing.docs
            .map((d) => fromDoc(d.data() as Record<string, unknown>))
            .filter((k) => !k.revokedAtMs).length;
        }
        if (activeCount >= MAX_ACTIVE_SERVICE_KEYS) {
          throw new KeyInputError(`Active service key limit reached (${MAX_ACTIVE_SERVICE_KEYS}). Revoke an unused key first.`);
        }
        tx.set(counterRef, { activeCount: activeCount + 1, updatedAtMs: nowMs }, { merge: true });
        tx.create(keysCol.doc(rec.id), rec);
        tx.create(hashesCol.doc(hash), { keyId: rec.id, createdAtMs: nowMs });
      });
      return { key: publicApiKey(rec, nowMs), secret };
    },

    async listPersonalKeys(ownerUid, nowMs = Date.now()) {
      const snap = await keysCol.where('ownerUid', '==', ownerUid).get();
      return snap.docs
        .map((d) => fromDoc(d.data() as Record<string, unknown>))
        .filter((k) => k.kind === 'personal')
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map((k) => publicApiKey(k, nowMs));
    },

    async listServiceKeys(nowMs = Date.now()) {
      const snap = await keysCol.where('kind', '==', 'service').get();
      return snap.docs
        .map((d) => fromDoc(d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map((k) => publicApiKey(k, nowMs));
    },

    async updatePersonalKeyTags(keyId, requester, naturalVoiceTags, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) return null;
      const ref = keysCol.doc(keyId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (rec.kind !== 'personal') return null;
        if (rec.ownerUid !== requester.uid && !requester.isOwner) return null;
        if (rec.revokedAtMs !== null) throw new KeyInputError('Cannot update a revoked API key.');
        const tags = normalizeKeyNaturalVoiceTags(naturalVoiceTags, true);
        tx.update(ref, { naturalVoiceTags: tags });
        return publicApiKey({ ...rec, naturalVoiceTags: tags }, nowMs);
      });
    },

    async revokeKey(keyId, requester, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) return false;
      const ref = keysCol.doc(keyId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (requester.expectedKind && rec.kind !== requester.expectedKind) return false;
        if (rec.kind === 'service' && !requester.isOwner) return false;
        if (rec.kind === 'personal' && rec.ownerUid !== requester.uid && !requester.isOwner) return false;
        if (!rec.revokedAtMs) {
          const counterRef = countersCol.doc(
            rec.kind === 'service' ? SERVICE_COUNTER_DOC_ID : personalCounterDocId(rec.ownerUid),
          );
          const counterSnap = await tx.get(counterRef);
          tx.update(ref, { revokedAtMs: nowMs });
          if (counterSnap.exists) {
            const nextCount = Math.max(0, Number(counterSnap.get('activeCount') ?? 0) - 1);
            tx.set(counterRef, { activeCount: nextCount, updatedAtMs: nowMs }, { merge: true });
          }
        }
        return true;
      });
    },

    async deletePersonalKeysForUser(ownerUid) {
      const snap = await keysCol.where('ownerUid', '==', ownerUid).get();
      let deleted = 0;
      for (const docSnap of snap.docs) {
        const rec = fromDoc(docSnap.data() as Record<string, unknown>);
        if (rec.kind !== 'personal') continue;
        await db.runTransaction(async (tx) => {
          tx.delete(docSnap.ref);
          if (rec.keyHash) tx.delete(hashesCol.doc(rec.keyHash));
        });
        deleted += 1;
      }
      await countersCol.doc(personalCounterDocId(ownerUid)).delete().catch(() => undefined);
      return deleted;
    },

    async updateServiceKeyCap(keyId, dailyCostCapThb, nowMs = Date.now()) {
      return this.updateServiceKey(keyId, { dailyCostCapThb }, nowMs);
    },

    async updateServiceKey(keyId, patch, nowMs = Date.now()) {
      if (!SAFE_KEY_ID.test(keyId)) throw new KeyInputError('Invalid service key id.');
      const hasCap = patch.dailyCostCapThb !== undefined;
      const hasTags = patch.naturalVoiceTags !== undefined;
      if (!hasCap && !hasTags) {
        throw new KeyInputError('At least one of dailyCostCapThb or naturalVoiceTags is required.');
      }
      const cap = hasCap ? normalizeDailyCostCapThb(patch.dailyCostCapThb) : undefined;
      const tags = hasTags ? normalizeKeyNaturalVoiceTags(patch.naturalVoiceTags, true) : undefined;
      const ref = keysCol.doc(keyId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new KeyInputError('Service key not found.');
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (rec.kind !== 'service') throw new KeyInputError('Service key not found.');
        const update: Record<string, unknown> = {};
        if (cap !== undefined) update.dailyCostCapThb = cap;
        if (tags !== undefined) update.naturalVoiceTags = tags;
        tx.update(ref, update);
        return publicApiKey(
          {
            ...rec,
            ...(cap !== undefined ? { dailyCostCapThb: cap } : {}),
            ...(tags !== undefined ? { naturalVoiceTags: tags } : {}),
          },
          nowMs,
        );
      });
    },

    async verifyKey(rawKey, nowMs = Date.now()) {
      if (!isManagedApiKeyFormat(rawKey)) return null;
      const hash = hashApiKey(rawKey);
      if (isNegativeCached(hash, nowMs)) return null;
      const hashSnap = await hashesCol.doc(hash).get();
      if (!hashSnap.exists) {
        rememberNegative(hash, nowMs);
        return null;
      }
      const keyId = String((hashSnap.data() as { keyId?: unknown })?.keyId ?? '');
      if (!SAFE_KEY_ID.test(keyId)) {
        rememberNegative(hash, nowMs);
        return null;
      }
      const keyRef = keysCol.doc(keyId);
      const keySnap = await keyRef.get();
      if (!keySnap.exists) {
        rememberNegative(hash, nowMs);
        return null;
      }
      const rec = fromDoc(keySnap.data() as Record<string, unknown>);
      if (rec.revokedAtMs !== null) {
        rememberNegative(hash, nowMs);
        return null;
      }
      // Best-effort update of lastUsedAtMs (throttled to at most once per 60s to limit writes)
      if (!rec.lastUsedAtMs || nowMs - rec.lastUsedAtMs >= 60_000) {
        keyRef.update({ lastUsedAtMs: nowMs }).catch(() => {});
        rec.lastUsedAtMs = nowMs;
      }
      return rec;
    },

    async reserveDailyCredits(keyId, credits, nowMs = Date.now()) {
      const ref = keysCol.doc(keyId);
      const today = getBangkokDayKey(nowMs);
      const amount = Math.max(0, Math.round(credits));
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new KeyInputError('API key not found or revoked.');
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (rec.revokedAtMs !== null) throw new KeyInputError('API key not found or revoked.');
        const used = rec.dayKey === today ? rec.dayCreditsUsed : 0;
        if (rec.dailyCreditLimit !== null && used + amount > rec.dailyCreditLimit) {
          throw new KeyDailyLimitError(rec.dailyCreditLimit, used, amount);
        }
        const nextUsed = used + amount;
        tx.update(ref, { dayKey: today, dayCreditsUsed: nextUsed });
        return { dayKey: today, dayCreditsUsed: nextUsed };
      });
    },

    async releaseDailyCredits(keyId, credits, dayKey) {
      const ref = keysCol.doc(keyId);
      const amount = Math.max(0, Math.round(credits));
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (rec.dayKey !== dayKey) return;
        tx.update(ref, { dayCreditsUsed: Math.max(0, rec.dayCreditsUsed - amount) });
      });
    },

    async consumePersonalKeyDailyRequest(keyId, ownerUid, dailyLimit, nowMs = Date.now()) {
      const keyRef = keysCol.doc(keyId);
      const ownerRef = dailyUsageCol.doc(ownerUid);
      const limit = Math.max(0, Math.floor(dailyLimit));
      const today = getBangkokDayKey(nowMs);
      return db.runTransaction(async (tx) => {
        const [keySnap, ownerSnap] = await Promise.all([tx.get(keyRef), tx.get(ownerRef)]);
        if (!keySnap.exists) throw new KeyInputError('API key not found or revoked.');
        const rec = fromDoc(keySnap.data() as Record<string, unknown>);
        if (rec.kind !== 'personal' || rec.revokedAtMs !== null) {
          throw new KeyInputError('API key not found or revoked.');
        }
        const sameKeyDay = rec.dayKey === today;
        const keyUsed = sameKeyDay ? rec.dayCalls : 0;
        const ownerData = ownerSnap.exists ? (ownerSnap.data() as { dayKey?: unknown; dayCalls?: unknown }) : null;
        const ownerUsed = ownerData && ownerData.dayKey === today ? Math.max(0, Math.round(Number(ownerData.dayCalls) || 0)) : 0;

        if (keyUsed >= limit) {
          throw new KeyDailyRequestLimitError(limit, keyUsed, 'key');
        }
        if (ownerUsed >= limit) {
          throw new KeyDailyRequestLimitError(limit, ownerUsed, 'user');
        }

        const nextKeyCalls = keyUsed + 1;
        const nextOwnerCalls = ownerUsed + 1;
        tx.update(
          keyRef,
          sameKeyDay
            ? { dayCalls: nextKeyCalls }
            : { dayKey: today, dayCreditsUsed: 0, dayCalls: nextKeyCalls },
        );
        tx.set(ownerRef, { dayKey: today, dayCalls: nextOwnerCalls, updatedAtMs: nowMs }, { merge: true });
        return { dayKey: today, keyDayCalls: nextKeyCalls, ownerDayCalls: nextOwnerCalls };
      });
    },

    /**
     * Soft daily THB safety cap for owner-operated service keys (e.g. LINE AutoCut).
     * SEC-014 note: actual Gemini token cost is only known after synthesis, so concurrent requests
     * arriving right before the ฿500/day cap can overshoot slightly by the in-flight burst.
     * This is acceptable because service keys are owner-only, bounded by `botPaidLimiter` (20 req/min,
     * typically ฿0.03–฿0.50/req), do not debit user wallets, and `recordServiceKeyCost` persists
     * actual spend atomically inside a Firestore transaction.
     */
    async checkServiceKeyCap(keyId, nowMs = Date.now()) {
      const snap = await keysCol.doc(keyId).get();
      if (!snap.exists) throw new KeyInputError('Service key not found or revoked.');
      const rec = fromDoc(snap.data() as Record<string, unknown>);
      if (rec.kind !== 'service' || rec.revokedAtMs !== null) {
        throw new KeyInputError('Service key not found or revoked.');
      }
      const today = getBangkokDayKey(nowMs);
      const used = rec.dayKey === today ? rec.dayCostThb : 0;
      if (used >= rec.dailyCostCapThb) {
        throw new ServiceKeyCapError(rec.dailyCostCapThb, used);
      }
    },

    async recordServiceKeyCost(keyId, costThb, nowMs = Date.now()) {
      const ref = keysCol.doc(keyId);
      const add = Math.max(0, Number(costThb) || 0);
      const today = getBangkokDayKey(nowMs);
      const thisMonth = getBangkokMonthKey(nowMs);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new KeyInputError('Service key not found.');
        const rec = fromDoc(snap.data() as Record<string, unknown>);
        if (rec.kind !== 'service') throw new KeyInputError('Service key not found.');
        const nextDayCost = (rec.dayKey === today ? rec.dayCostThb : 0) + add;
        const nextDayCalls = (rec.dayKey === today ? rec.dayCalls : 0) + 1;
        const nextMonthCost = (rec.monthKey === thisMonth ? rec.monthCostThb : 0) + add;
        const nextMonthCalls = (rec.monthKey === thisMonth ? rec.monthCalls : 0) + 1;
        const reached80 = rec.dailyCostCapThb > 0 && nextDayCost >= rec.dailyCostCapThb * 0.8;
        const crossed80 = reached80 && rec.alert80DayKey !== today;

        tx.update(ref, {
          dayKey: today,
          dayCostThb: nextDayCost,
          dayCalls: nextDayCalls,
          monthKey: thisMonth,
          monthCostThb: nextMonthCost,
          monthCalls: nextMonthCalls,
          ...(crossed80 ? { alert80DayKey: today } : {}),
        });
        return { dayCostThb: nextDayCost, dailyCostCapThb: rec.dailyCostCapThb, crossed80 };
      });
    },
  };
}

export function createApiKeyStore(opts: {
  hasCredentials: boolean;
  production: boolean;
  db?: Firestore;
  allowMemoryInProduction?: boolean;
}): ApiKeyStore {
  if (opts.hasCredentials && opts.db) return createFirestoreApiKeyStore(opts.db);
  if (opts.production && !opts.allowMemoryInProduction) {
    throw new Error('API key store requires Firestore in production');
  }
  return createMemoryApiKeyStore();
}
