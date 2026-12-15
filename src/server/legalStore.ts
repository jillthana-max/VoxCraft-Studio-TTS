/**
 * Server-only store for user legal acceptances (BL-040): `legalAcceptances/{uid}` in Firestore
 * (with an in-memory fallback for local dev / tests without credentials).
 */
import type { Firestore } from 'firebase-admin/firestore';
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  VOICE_CLONE_CONSENT_VERSION,
  buildLegalStatus,
  isAppLegalAccepted,
} from '../shared/legal/versions.ts';
import { requiresAppLegalAcceptance, type ApiActor } from './apiAccess.ts';
import { CONSENT_RETENTION_MS } from './consentRetention.ts';

const COLLECTION = 'legalAcceptances';
const SAFE_UID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface LegalAcceptanceRecord {
  uid: string;
  termsVersion?: string;
  termsAcceptedAtMs?: number;
  privacyVersion?: string;
  privacyAcceptedAtMs?: number;
  voiceCloneVersion?: string;
  voiceCloneAcceptedAtMs?: number;
  updatedAtMs: number;
  deletedAtMs?: number;
  purgeAfterMs?: number;
}

export interface LegalStore {
  get(uid: string): Promise<LegalAcceptanceRecord | null>;
  acceptApp(uid: string, termsVersion: string, privacyVersion: string, nowMs?: number): Promise<LegalAcceptanceRecord>;
  acceptVoiceClone(uid: string, voiceCloneVersion: string, nowMs?: number): Promise<LegalAcceptanceRecord>;
  markAccountDeleted(uid: string, nowMs?: number, retentionMs?: number): Promise<void>;
  listExpiredDeleted(nowMs?: number): Promise<LegalAcceptanceRecord[]>;
  hardDelete(uid: string): Promise<void>;
}

export type LegalAcceptPayload =
  | { scope: 'app'; termsVersion: string; privacyVersion: string }
  | { scope: 'voice_clone'; voiceCloneVersion: string };

export function validateLegalAcceptPayload(
  body: unknown,
  current = {
    terms: LEGAL_TERMS_VERSION,
    privacy: LEGAL_PRIVACY_VERSION,
    voiceClone: VOICE_CLONE_CONSENT_VERSION,
  },
): { ok: true; data: LegalAcceptPayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid request body.' };
  }
  const b = body as Record<string, unknown>;
  if (b.scope === 'app') {
    if (b.termsVersion !== current.terms || b.privacyVersion !== current.privacy) {
      return {
        ok: false,
        error: 'The accepted terms/privacy version does not match the current version. Please refresh and try again.',
      };
    }
    return { ok: true, data: { scope: 'app', termsVersion: current.terms, privacyVersion: current.privacy } };
  }
  if (b.scope === 'voice_clone') {
    if (b.voiceCloneVersion !== current.voiceClone) {
      return {
        ok: false,
        error: 'The accepted voice-cloning consent version does not match the current version. Please refresh and try again.',
      };
    }
    return { ok: true, data: { scope: 'voice_clone', voiceCloneVersion: current.voiceClone } };
  }
  return { ok: false, error: 'Scope must be "app" or "voice_clone".' };
}

function fromDoc(uid: string, d: Record<string, unknown>): LegalAcceptanceRecord {
  return {
    uid: typeof d.uid === 'string' && d.uid ? d.uid : uid,
    ...(typeof d.termsVersion === 'string' ? { termsVersion: d.termsVersion } : {}),
    ...(Number(d.termsAcceptedAtMs) > 0 ? { termsAcceptedAtMs: Number(d.termsAcceptedAtMs) } : {}),
    ...(typeof d.privacyVersion === 'string' ? { privacyVersion: d.privacyVersion } : {}),
    ...(Number(d.privacyAcceptedAtMs) > 0 ? { privacyAcceptedAtMs: Number(d.privacyAcceptedAtMs) } : {}),
    ...(typeof d.voiceCloneVersion === 'string' ? { voiceCloneVersion: d.voiceCloneVersion } : {}),
    ...(Number(d.voiceCloneAcceptedAtMs) > 0 ? { voiceCloneAcceptedAtMs: Number(d.voiceCloneAcceptedAtMs) } : {}),
    updatedAtMs: Number(d.updatedAtMs) || 0,
    ...(Number(d.deletedAtMs) > 0 ? { deletedAtMs: Number(d.deletedAtMs) } : {}),
    ...(Number(d.purgeAfterMs) > 0 ? { purgeAfterMs: Number(d.purgeAfterMs) } : {}),
  };
}

export function createMemoryLegalStore(): LegalStore {
  const map = new Map<string, LegalAcceptanceRecord>();
  return {
    async get(uid) {
      if (!SAFE_UID.test(uid)) return null;
      const rec = map.get(uid);
      return rec ? { ...rec } : null;
    },
    async acceptApp(uid, termsVersion, privacyVersion, nowMs = Date.now()) {
      if (!SAFE_UID.test(uid)) throw new Error('Invalid uid.');
      const prev = map.get(uid);
      const next: LegalAcceptanceRecord = {
        ...(prev ?? { uid, updatedAtMs: nowMs }),
        uid,
        termsVersion,
        termsAcceptedAtMs: nowMs,
        privacyVersion,
        privacyAcceptedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      delete next.deletedAtMs;
      delete next.purgeAfterMs;
      map.set(uid, next);
      return { ...next };
    },
    async acceptVoiceClone(uid, voiceCloneVersion, nowMs = Date.now()) {
      if (!SAFE_UID.test(uid)) throw new Error('Invalid uid.');
      const prev = map.get(uid);
      const next: LegalAcceptanceRecord = {
        ...(prev ?? { uid, updatedAtMs: nowMs }),
        uid,
        voiceCloneVersion,
        voiceCloneAcceptedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      delete next.deletedAtMs;
      delete next.purgeAfterMs;
      map.set(uid, next);
      return { ...next };
    },
    async markAccountDeleted(uid, nowMs = Date.now(), retentionMs = CONSENT_RETENTION_MS) {
      if (!SAFE_UID.test(uid)) return;
      const prev = map.get(uid);
      if (!prev) return;
      map.set(uid, {
        ...prev,
        deletedAtMs: nowMs,
        purgeAfterMs: nowMs + retentionMs,
        updatedAtMs: nowMs,
      });
    },
    async listExpiredDeleted(nowMs = Date.now()) {
      return [...map.values()]
        .filter((r) => Boolean(r.deletedAtMs && (r.purgeAfterMs ?? r.deletedAtMs + CONSENT_RETENTION_MS) <= nowMs))
        .map((r) => ({ ...r }));
    },
    async hardDelete(uid) {
      if (!SAFE_UID.test(uid)) return;
      map.delete(uid);
    },
  };
}

export function createFirestoreLegalStore(db: Firestore): LegalStore {
  const col = db.collection(COLLECTION);
  return {
    async get(uid) {
      if (!SAFE_UID.test(uid)) return null;
      const snap = await col.doc(uid).get();
      return snap.exists ? fromDoc(uid, snap.data() as Record<string, unknown>) : null;
    },
    async acceptApp(uid, termsVersion, privacyVersion, nowMs = Date.now()) {
      if (!SAFE_UID.test(uid)) throw new Error('Invalid uid.');
      const patch = {
        uid,
        termsVersion,
        termsAcceptedAtMs: nowMs,
        privacyVersion,
        privacyAcceptedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      await col.doc(uid).set(patch, { merge: true });
      const snap = await col.doc(uid).get();
      return fromDoc(uid, (snap.data() as Record<string, unknown>) ?? patch);
    },
    async acceptVoiceClone(uid, voiceCloneVersion, nowMs = Date.now()) {
      if (!SAFE_UID.test(uid)) throw new Error('Invalid uid.');
      const patch = {
        uid,
        voiceCloneVersion,
        voiceCloneAcceptedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      await col.doc(uid).set(patch, { merge: true });
      const snap = await col.doc(uid).get();
      return fromDoc(uid, (snap.data() as Record<string, unknown>) ?? patch);
    },
    async markAccountDeleted(uid, nowMs = Date.now(), retentionMs = CONSENT_RETENTION_MS) {
      if (!SAFE_UID.test(uid)) return;
      const snap = await col.doc(uid).get();
      if (!snap.exists) return;
      await col.doc(uid).set(
        {
          deletedAtMs: nowMs,
          purgeAfterMs: nowMs + retentionMs,
          updatedAtMs: nowMs,
        },
        { merge: true },
      );
    },
    async listExpiredDeleted(nowMs = Date.now()) {
      const snap = await col.where('purgeAfterMs', '<=', nowMs).limit(500).get();
      return snap.docs
        .map((d) => fromDoc(d.id, d.data() as Record<string, unknown>))
        .filter((r) => Boolean(r.deletedAtMs));
    },
    async hardDelete(uid) {
      if (!SAFE_UID.test(uid)) return;
      await col.doc(uid).delete();
    },
  };
}

export function createLegalStore(db?: Firestore | null): LegalStore {
  return db ? createFirestoreLegalStore(db) : createMemoryLegalStore();
}

/**
 * Bounded in-memory TTL cache around `LegalStore` (SEC-008) so personal API key
 * and web requests do not incur a Firestore read on every call while still picking
 * up acceptances/deletions immediately on this instance and expiring within `ttlMs`.
 */
export function createCachedLegalStore(
  inner: LegalStore,
  options?: { ttlMs?: number; maxEntries?: number; now?: () => number },
): LegalStore {
  const ttlMs = options?.ttlMs ?? 60_000;
  const maxEntries = options?.maxEntries ?? 1000;
  const now = options?.now ?? (() => Date.now());
  const cache = new Map<string, { record: LegalAcceptanceRecord | null; expiresAtMs: number }>();

  const setCached = (uid: string, record: LegalAcceptanceRecord | null) => {
    if (!cache.has(uid) && cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(uid, { record: record ? { ...record } : null, expiresAtMs: now() + ttlMs });
  };

  return {
    async get(uid) {
      if (!SAFE_UID.test(uid)) return null;
      const entry = cache.get(uid);
      if (entry && entry.expiresAtMs > now()) {
        return entry.record ? { ...entry.record } : null;
      }
      if (entry) cache.delete(uid);
      const fresh = await inner.get(uid);
      setCached(uid, fresh);
      return fresh ? { ...fresh } : null;
    },
    async acceptApp(uid, termsVersion, privacyVersion, nowMs) {
      const updated = await inner.acceptApp(uid, termsVersion, privacyVersion, nowMs);
      setCached(uid, updated);
      return { ...updated };
    },
    async acceptVoiceClone(uid, voiceCloneVersion, nowMs) {
      const updated = await inner.acceptVoiceClone(uid, voiceCloneVersion, nowMs);
      setCached(uid, updated);
      return { ...updated };
    },
    async markAccountDeleted(uid, nowMs, retentionMs) {
      await inner.markAccountDeleted(uid, nowMs, retentionMs);
      cache.delete(uid);
    },
    listExpiredDeleted(nowMs) {
      return inner.listExpiredDeleted(nowMs);
    },
    async hardDelete(uid) {
      await inner.hardDelete(uid);
      cache.delete(uid);
    },
  };
}

export type ApiKeyLegalCheck =
  | { allowed: true }
  | {
      allowed: false;
      status: 403;
      code: 'LEGAL_ACCEPTANCE_REQUIRED';
      error: string;
      legal: ReturnType<typeof buildLegalStatus>;
    };

/**
 * Enforces the current Terms/Privacy acceptance gate for Personal API keys (`vxk_`)
 * on `/api/bot/*` and `/mcp` (SEC-008). Service keys (owner-run LINE AutoCut) are exempt.
 */
export async function checkApiKeyLegalAcceptance(
  identity: { actor: ApiActor; uid: string },
  legalStore: Pick<LegalStore, 'get'>,
  opts?: { path?: string; method?: string },
): Promise<ApiKeyLegalCheck> {
  if (identity.actor !== 'personal_key') return { allowed: true };
  if (opts?.path !== undefined && !requiresAppLegalAcceptance(opts.path, opts.method ?? 'POST')) {
    return { allowed: true };
  }
  const accepted = await legalStore.get(identity.uid);
  if (isAppLegalAccepted(accepted)) return { allowed: true };
  return {
    allowed: false,
    status: 403,
    code: 'LEGAL_ACCEPTANCE_REQUIRED',
    error:
      'Please sign in to the VoxCraft web app and accept the current Terms of Service and Privacy Policy before using your API key.',
    legal: buildLegalStatus(accepted),
  };
}
