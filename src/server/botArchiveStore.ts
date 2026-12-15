import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { hasGoogleCredentials } from './gcpCredentials.ts';
import { loadFirebaseServerConfig, type FirebaseServerConfig } from './firebaseConfig.ts';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  BOT_RETENTION_DAYS,
  BOT_RETENTION_MS,
  applyBotUsageToLedger,
  buildBotDownloadFilename,
  buildBotRecordTitle,
  createEmptyBotUsageLedger,
  isBotRecordExpired,
  isSafeBotRecordId,
  normalizeBotUsageLedger,
  summarizeBotRecordsUsage,
  toFirestoreBotRecord,
  type BotHistoryRecord,
  type BotHistoryResponse,
  type BotUsageLedger,
} from './botArchiveUtils.ts';
import type { UsageCostSummary } from '../shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOT_SUMMARY_DOC_PATH = 'botArchive/summary';
const BOT_RECORDS_COLLECTION_PATH = 'botArchive/summary/records';
const MAX_STORED_AUDIO_BYTES = 24 * 1024 * 1024;
const MAX_MEMORY_RECORDS = 50;
const MAX_MEMORY_TOTAL_BYTES = 80 * 1024 * 1024;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const WRITE_CLEANUP_THROTTLE_MS = 60 * 60 * 1000;
const READ_CLEANUP_THROTTLE_MS = 15 * 60 * 1000;

interface MemoryBotItem {
  record: BotHistoryRecord;
  buffer: Buffer | null;
}

let cachedConfig: FirebaseServerConfig | null = null;
let cloudArchiveEnabled: boolean | null = null;

function safeReadFile(p: string): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function loadConfig(): FirebaseServerConfig {
  if (!cachedConfig) {
    cachedConfig = loadFirebaseServerConfig(process.env, safeReadFile, process.cwd());
  }
  return cachedConfig;
}

/** Whether the archive can use Firestore/Storage; otherwise the in-memory fallback is used. */
export function isCloudArchiveEnabled(): boolean {
  if (cloudArchiveEnabled === null) {
    const hasProject = loadConfig().projectId !== '';
    const hasCreds = hasGoogleCredentials(process.env, fs.existsSync, os.homedir(), process.platform);
    cloudArchiveEnabled = hasProject && hasCreds;
    if (!cloudArchiveEnabled) {
      console.warn(
        '[bot-archive] Google credentials not found — using in-memory archive (see docs/deploy.md#local-credentials)',
      );
    }
  }
  return cloudArchiveEnabled;
}

/** Firestore + Storage bucket via firebase-admin, or null when Google credentials are unavailable. */
export function getAdminServices(): {
  db: Firestore;
  bucket: ReturnType<ReturnType<typeof getStorage>['bucket']> | null;
} | null {
  if (!isCloudArchiveEnabled()) return null;
  const cfg = loadConfig();

  const adminApp = getApps().length
    ? getApp()
    : initializeApp({
        projectId: cfg.projectId,
        ...(cfg.storageBucket ? { storageBucket: cfg.storageBucket } : {}),
      });

  const db =
    cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
      ? getFirestore(adminApp, cfg.firestoreDatabaseId)
      : getFirestore(adminApp);

  const bucket = cfg.storageBucket ? getStorage(adminApp).bucket(cfg.storageBucket) : null;
  return { db, bucket };
}

// Resilient in-memory fallback used automatically if preview IAM is not yet granted
let memoryLedger: BotUsageLedger = createEmptyBotUsageLedger();
const memoryItems = new Map<string, MemoryBotItem>();
let lastCleanupAtMs = 0;
let lastPurgedCount = 0;
let cleanupTimerStarted = false;

function evictMemoryOverflow() {
  // Always drop expired records first
  const now = Date.now();
  for (const [id, item] of memoryItems.entries()) {
    if (isBotRecordExpired(item.record.createdAtMs, now)) {
      memoryItems.delete(id);
    }
  }

  // Enforce count and byte caps (oldest first)
  const ordered = Array.from(memoryItems.values()).sort(
    (a, b) => a.record.createdAtMs - b.record.createdAtMs,
  );
  let totalBytes = ordered.reduce((sum, item) => sum + (item.buffer?.length ?? 0), 0);
  while (
    ordered.length > MAX_MEMORY_RECORDS ||
    (totalBytes > MAX_MEMORY_TOTAL_BYTES && ordered.length > 1)
  ) {
    const oldest = ordered.shift();
    if (!oldest) break;
    totalBytes -= oldest.buffer?.length ?? 0;
    memoryItems.delete(oldest.record.id);
  }
}

function deserializeFirestoreRecord(id: string, data: Record<string, unknown>): BotHistoryRecord | null {
  if (!isSafeBotRecordId(id)) return null;
  const createdAtMs = Number(data.createdAtMs) || 0;
  const expiresAtMs = Number(data.expiresAtMs) || createdAtMs + BOT_RETENTION_MS;
  const format = data.format === 'wav' ? 'wav' : 'mp3';
  const rawUsage = (data.usage as Record<string, unknown>) || {};
  const usage: UsageCostSummary = {
    model: String(rawUsage.model ?? data.modelUsed ?? ''),
    action: (rawUsage.action === 'direct' ? 'direct' : 'generate') as UsageCostSummary['action'],
    inputTokens: Math.max(0, Number(rawUsage.inputTokens) || 0),
    outputTokens: Math.max(0, Number(rawUsage.outputTokens) || 0),
    estimatedCostUsd: Math.max(0, Number(rawUsage.estimatedCostUsd) || 0),
    estimatedCostThb: Math.max(0, Number(rawUsage.estimatedCostThb) || 0),
    timestamp: Number(rawUsage.timestamp) || createdAtMs,
  };

  return {
    id,
    title: String(data.title ?? 'Bot Audio'),
    text: String(data.text ?? ''),
    textPreview: String(data.textPreview ?? ''),
    voiceUsed: String(data.voiceUsed ?? 'Kore'),
    modelUsed: String(data.modelUsed ?? 'gemini-3.8-flash-tts'),
    language: String(data.language ?? 'auto'),
    emotion: String(data.emotion ?? 'natural'),
    style: String(data.style ?? ''),
    format,
    mimeType: String(data.mimeType ?? (format === 'wav' ? 'audio/wav' : 'audio/mpeg')),
    durationSec: Math.max(0, Number(data.durationSec) || 0),
    fileSizeBytes: Math.max(0, Number(data.fileSizeBytes) || 0),
    storagePath: String(data.storagePath ?? `bot-audio/${id}.${format}`),
    source: data.source === 'api' ? 'api' : 'mcp',
    usage,
    createdAtMs,
    expiresAtMs,
    hasAudio: Boolean(data.hasAudio ?? true),
    ...(typeof data.requestHash === 'string' ? { requestHash: data.requestHash } : {}),
    ...(typeof data.ownerUid === 'string' && data.ownerUid ? { ownerUid: data.ownerUid } : {}),
    ...(typeof data.apiKeyId === 'string' && data.apiKeyId ? { apiKeyId: data.apiKeyId } : {}),
  };
}

export interface BotOwnerFilter {
  ownerUid?: string;
  /** When true, records without `ownerUid` (pre-phase-4 legacy records) are also matched. */
  includeLegacy?: boolean;
}

function matchesOwner(recordOwnerUid: string | undefined, filter?: BotOwnerFilter): boolean {
  if (!filter?.ownerUid) return true;
  if (recordOwnerUid === filter.ownerUid) return true;
  if (filter.includeLegacy && !recordOwnerUid) return true;
  return false;
}

export async function purgeExpiredBotRecords(options?: { force?: boolean; minIntervalMs?: number }): Promise<number> {
  const now = Date.now();
  const minInterval = options?.minIntervalMs ?? READ_CLEANUP_THROTTLE_MS;
  if (!options?.force && now - lastCleanupAtMs < minInterval) {
    return 0;
  }
  lastCleanupAtMs = now;

  let purged = 0;

  // 1. Clean memory fallback
  for (const [id, item] of memoryItems.entries()) {
    if (isBotRecordExpired(item.record.createdAtMs, now)) {
      memoryItems.delete(id);
      purged += 1;
    }
  }

  // 2. Clean Cloud Firestore + Firebase Storage
  try {
    const services = getAdminServices();
    if (services) {
      const expiredSnap = await services.db
        .collection(BOT_RECORDS_COLLECTION_PATH)
        .where('expiresAtMs', '<=', now)
        .limit(100)
        .get();

      for (const docSnap of expiredSnap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
        if (services.bucket && storagePath.startsWith('bot-audio/')) {
          try {
            await services.bucket.file(storagePath).delete({ ignoreNotFound: true });
          } catch {
            // Continue deleting metadata even if object was already removed
          }
        }
        try {
          await docSnap.ref.delete();
          purged += 1;
        } catch {
          // Ignore individual deletion failure
        }
      }
    }
  } catch {
    // Cloud Admin IAM may not be enabled in preview; memory cleanup already succeeded
  }

  if (purged > 0) {
    lastPurgedCount = purged;
  }
  return purged;
}

export function startBotCleanupScheduler(): void {
  if (cleanupTimerStarted) return;
  cleanupTimerStarted = true;
  const timer = setInterval(() => {
    void purgeExpiredBotRecords({ force: true }).catch(() => {});
  }, CLEANUP_INTERVAL_MS);
  timer.unref();
}

export async function recordBotSpeechArchive(params: {
  text: string;
  voiceUsed: string;
  modelUsed: string;
  language: string;
  emotion: string;
  style: string;
  format: 'mp3' | 'wav';
  mimeType: string;
  durationSec: number;
  buffer: Buffer;
  source: 'mcp' | 'api';
  usage: UsageCostSummary;
  /** Request fingerprint used to reuse this file for identical later requests. */
  requestHash?: string;
  /** Owner UID (or virtual on-behalf-of UID) for per-user history isolation. */
  ownerUid?: string;
  /** ID of the API key that generated this record, if any. */
  apiKeyId?: string;
  /** Whether to count this call in the global owner bot ledger (`botArchive/summary`). Default true. */
  countInGlobalLedger?: boolean;
}): Promise<{ id: string; storageBackend: 'cloud' | 'memory' }> {
  const now = Date.now();
  const countInGlobalLedger = params.countInGlobalLedger !== false;
  const id = `bot_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const cleanText = params.text.slice(0, 15000);
  const textPreview = cleanText.replace(/\s+/g, ' ').trim().slice(0, 280);
  const title = buildBotRecordTitle(cleanText, params.voiceUsed);
  const storagePath = `bot-audio/${id}.${params.format}`;
  const canStoreBuffer = params.buffer.length > 0 && params.buffer.length <= MAX_STORED_AUDIO_BYTES;

  const record: BotHistoryRecord = {
    id,
    title,
    text: cleanText,
    textPreview,
    voiceUsed: params.voiceUsed.slice(0, 160),
    modelUsed: params.modelUsed.slice(0, 64),
    language: params.language.slice(0, 32),
    emotion: params.emotion.slice(0, 64),
    style: params.style.slice(0, 400),
    format: params.format,
    mimeType: params.mimeType,
    durationSec: params.durationSec,
    fileSizeBytes: params.buffer.length,
    storagePath,
    source: params.source,
    usage: params.usage,
    createdAtMs: now,
    expiresAtMs: now + BOT_RETENTION_MS,
    hasAudio: canStoreBuffer,
    ...(params.requestHash ? { requestHash: params.requestHash } : {}),
    ...(params.ownerUid ? { ownerUid: params.ownerUid } : {}),
    ...(params.apiKeyId ? { apiKeyId: params.apiKeyId } : {}),
  };

  // Always update in-memory mirror first
  if (countInGlobalLedger) {
    memoryLedger = applyBotUsageToLedger(memoryLedger, params.usage, params.source, 'speak', now);
  }
  memoryItems.set(id, {
    record,
    buffer: canStoreBuffer ? Buffer.from(params.buffer) : null,
  });
  evictMemoryOverflow();

  // Persist to Cloud Firestore + Firebase Storage when available
  let storageBackend: 'cloud' | 'memory' = 'memory';
  try {
    const services = getAdminServices();
    if (services) {
      let uploadedToStorage = false;
      if (services.bucket && canStoreBuffer) {
        try {
          await services.bucket.file(storagePath).save(params.buffer, {
            resumable: false,
            contentType: params.mimeType,
            metadata: {
              cacheControl: 'private, max-age=86400',
              metadata: {
                source: params.source,
                voiceUsed: record.voiceUsed,
                expiresAtMs: String(record.expiresAtMs),
              },
            },
          });
          uploadedToStorage = true;
        } catch {
          uploadedToStorage = false;
        }
      }

      const persistedRecord: BotHistoryRecord = {
        ...record,
        hasAudio: uploadedToStorage,
      };

      const recordRef = services.db.doc(`${BOT_RECORDS_COLLECTION_PATH}/${id}`);
      if (countInGlobalLedger) {
        const summaryRef = services.db.doc(BOT_SUMMARY_DOC_PATH);
        await services.db.runTransaction(async (tx) => {
          const snap = await tx.get(summaryRef);
          const existing = snap.exists ? (snap.data() as Partial<BotUsageLedger>) : null;
          const nextLedger = applyBotUsageToLedger(
            normalizeBotUsageLedger(existing, now),
            params.usage,
            params.source,
            'speak',
            now,
          );
          tx.set(summaryRef, { ...nextLedger, updatedAtMs: now }, { merge: true });
          tx.set(recordRef, toFirestoreBotRecord(persistedRecord));
        });
      } else {
        await recordRef.set(toFirestoreBotRecord(persistedRecord));
      }

      storageBackend = 'cloud';
      // Run throttled non-blocking 30-day cleanup in background
      void purgeExpiredBotRecords({ minIntervalMs: WRITE_CLEANUP_THROTTLE_MS }).catch(() => {});
    }
  } catch {
    storageBackend = 'memory';
  }

  return { id, storageBackend };
}

export async function recordBotDirectUsage(params: {
  source: 'mcp' | 'api';
  usage: UsageCostSummary;
  countInGlobalLedger?: boolean;
}): Promise<void> {
  if (params.countInGlobalLedger === false) return;
  const now = Date.now();
  memoryLedger = applyBotUsageToLedger(memoryLedger, params.usage, params.source, 'direct', now);

  try {
    const services = getAdminServices();
    if (!services) return;
    const summaryRef = services.db.doc(BOT_SUMMARY_DOC_PATH);
    await services.db.runTransaction(async (tx) => {
      const snap = await tx.get(summaryRef);
      const existing = snap.exists ? (snap.data() as Partial<BotUsageLedger>) : null;
      const nextLedger = applyBotUsageToLedger(
        normalizeBotUsageLedger(existing, now),
        params.usage,
        params.source,
        'direct',
        now,
      );
      tx.set(summaryRef, { ...nextLedger, updatedAtMs: now }, { merge: true });
    });
  } catch {
    // Graceful memory fallback
  }
}

const DIRECT_CACHE_COLLECTION_PATH = 'botArchive/summary/directCache';
const memoryDirectCache = new Map<string, { result: unknown; expiresAtMs: number; ownerUid?: string }>();
const SAFE_HASH_REGEX = /^[a-zA-Z0-9_-]{1,100}$/;
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/** Current usage ledger (normalized to today / this month). */
export async function getBotUsageLedger(): Promise<BotUsageLedger> {
  const now = Date.now();
  try {
    const services = getAdminServices();
    if (services) {
      const snap = await services.db.doc(BOT_SUMMARY_DOC_PATH).get();
      return normalizeBotUsageLedger(snap.exists ? (snap.data() as Partial<BotUsageLedger>) : null, now);
    }
  } catch {
    // fall through to memory
  }
  return normalizeBotUsageLedger(memoryLedger, now);
}

/** Unexpired archived speech generated from an identical request, with its audio. */
export async function findReusableBotSpeech(
  hash: string,
  ownerUid?: string,
): Promise<{
  archiveId: string;
  buffer: Buffer;
  speech: {
    mimeType: string;
    format: 'mp3' | 'wav';
    durationSec: number;
    modelUsed: string;
    voiceUsed: string;
    usage: UsageCostSummary;
  };
} | null> {
  if (!SAFE_HASH_REGEX.test(hash)) return null;
  const ownerFilter: BotOwnerFilter | undefined = ownerUid ? { ownerUid } : undefined;
  const toHit = (rec: BotHistoryRecord, buffer: Buffer) => ({
    archiveId: rec.id,
    buffer,
    speech: {
      mimeType: rec.mimeType,
      format: rec.format,
      durationSec: rec.durationSec,
      modelUsed: rec.modelUsed,
      voiceUsed: rec.voiceUsed,
      usage: rec.usage,
    },
  });

  for (const item of memoryItems.values()) {
    if (
      item.record.requestHash === hash &&
      item.buffer &&
      !isBotRecordExpired(item.record.createdAtMs) &&
      matchesOwner(item.record.ownerUid, ownerFilter)
    ) {
      return toHit(item.record, item.buffer);
    }
  }

  try {
    const services = getAdminServices();
    if (!services?.bucket) return null;
    const snap = await services.db.collection(BOT_RECORDS_COLLECTION_PATH).where('requestHash', '==', hash).limit(5).get();
    const candidates = snap.docs
      .map((d) => deserializeFirestoreRecord(d.id, d.data() as Record<string, unknown>))
      .filter(
        (r): r is BotHistoryRecord =>
          !!r && r.hasAudio && !isBotRecordExpired(r.createdAtMs) && matchesOwner(r.ownerUid, ownerFilter),
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
    for (const rec of candidates) {
      if (!rec.storagePath.startsWith('bot-audio/')) continue;
      const file = services.bucket.file(rec.storagePath);
      const [exists] = await file.exists();
      if (!exists) continue;
      const [buffer] = await file.download();
      return toHit(rec, buffer);
    }
  } catch {
    // On lookup failure generate normally
  }
  return null;
}

export async function findCachedBotDirect<T = unknown>(hash: string): Promise<T | null> {
  if (!SAFE_HASH_REGEX.test(hash)) return null;
  const now = Date.now();
  const mem = memoryDirectCache.get(hash);
  if (mem && mem.expiresAtMs > now) return mem.result as T;
  try {
    const services = getAdminServices();
    if (!services) return null;
    const snap = await services.db.doc(`${DIRECT_CACHE_COLLECTION_PATH}/${hash}`).get();
    const data = snap.exists ? (snap.data() as { result?: unknown; expiresAtMs?: number }) : null;
    if (data?.result && Number(data.expiresAtMs) > now) return data.result as T;
  } catch {
    // treat as cache miss
  }
  return null;
}

/** Caches a direct-scripting result for reuse and charges its usage once. */
export async function saveBotDirect(params: {
  hash: string;
  result: { usage: UsageCostSummary };
  source: 'mcp' | 'api';
  ownerUid?: string;
  countInGlobalLedger?: boolean;
}): Promise<void> {
  const expiresAtMs = Date.now() + BOT_RETENTION_MS;
  if (SAFE_HASH_REGEX.test(params.hash)) {
    memoryDirectCache.set(params.hash, {
      result: params.result,
      expiresAtMs,
      ...(params.ownerUid ? { ownerUid: params.ownerUid } : {}),
    });
    if (memoryDirectCache.size > 500) {
      const oldest = memoryDirectCache.keys().next().value;
      if (oldest) memoryDirectCache.delete(oldest);
    }
    try {
      const services = getAdminServices();
      if (services) {
        await services.db
          .doc(`${DIRECT_CACHE_COLLECTION_PATH}/${params.hash}`)
          .set({
            result: params.result,
            expiresAtMs,
            createdAtMs: Date.now(),
            ...(params.ownerUid ? { ownerUid: params.ownerUid } : {}),
          });
      }
    } catch {
      // caching is best effort
    }
  }
  await recordBotDirectUsage({
    source: params.source,
    usage: params.result.usage,
    countInGlobalLedger: params.countInGlobalLedger,
  });
}

export function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === 9 || code === 'FAILED_PRECONDITION' || code === 'failed-precondition') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('FAILED_PRECONDITION') || /requires an index/i.test(msg);
}

/**
 * Queries `botArchive/summary/records` using an owner-scoped composite index when
 * `ownerFilter` excludes legacy records, falling back to the global latest-200 scan
 * with a warning if the Firestore composite index has not been deployed yet.
 */
export async function queryBotArchiveRecords(
  db: Firestore,
  ownerFilter?: BotOwnerFilter,
  limit = 200,
  warn: (msg: string) => void = (m) => console.warn(m),
) {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit) || 200));
  const col = db.collection(BOT_RECORDS_COLLECTION_PATH);
  if (ownerFilter && !ownerFilter.includeLegacy) {
    try {
      return await col
        .where('ownerUid', '==', ownerFilter.ownerUid)
        .orderBy('createdAtMs', 'desc')
        .limit(safeLimit)
        .get();
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      warn(
        '[bot-archive] Missing Firestore composite index for botArchive/summary/records ' +
          '(ownerUid ASC, createdAtMs DESC). Falling back to latest-200 global scan. ' +
          'Deploy firestore.indexes.json to ensure owner-scoped history scales across users.',
      );
    }
  }
  return col.orderBy('createdAtMs', 'desc').limit(200).get();
}

export async function getBotArchiveSnapshot(options?: {
  forceCleanup?: boolean;
  ownerUid?: string;
  includeLegacy?: boolean;
  /** Optional max records to fetch (1–200, default 200). */
  limit?: number;
  /** When true (personal_key / service_key), never expose global ledger, storageBackend, lastPurgedCount, or allow forceCleanup. */
  scopedView?: boolean;
}): Promise<BotHistoryResponse> {
  const now = Date.now();
  const scopedView = options?.scopedView === true;
  const ownerFilter: BotOwnerFilter | undefined = options?.ownerUid
    ? { ownerUid: options.ownerUid, includeLegacy: options.includeLegacy }
    : undefined;
  await purgeExpiredBotRecords({
    force: scopedView ? false : options?.forceCleanup,
    minIntervalMs: READ_CLEANUP_THROTTLE_MS,
  });

  try {
    const services = getAdminServices();
    if (services) {
      const recordsPromise = queryBotArchiveRecords(services.db, ownerFilter, options?.limit ?? 200);
      const [summarySnap, recordsSnap] = scopedView
        ? [null, await recordsPromise]
        : await Promise.all([services.db.doc(BOT_SUMMARY_DOC_PATH).get(), recordsPromise]);

      const records: BotHistoryRecord[] = [];
      let totalStorageBytes = 0;

      for (const docSnap of recordsSnap.docs) {
        const rec = deserializeFirestoreRecord(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (!rec || isBotRecordExpired(rec.createdAtMs, now)) continue;
        if (!matchesOwner(rec.ownerUid, ownerFilter)) continue;
        // If audio is still cached in local memory even if Storage upload failed earlier, mark hasAudio true
        const memHasAudio = Boolean(memoryItems.get(rec.id)?.buffer);
        const finalRec: BotHistoryRecord = {
          ...rec,
          hasAudio: rec.hasAudio || memHasAudio,
        };
        records.push(finalRec);
        totalStorageBytes += finalRec.fileSizeBytes;
      }

      if (scopedView) {
        return {
          usage: summarizeBotRecordsUsage(records, now),
          records,
          retentionDays: BOT_RETENTION_DAYS,
          totalStorageBytes,
        };
      }

      const usage = normalizeBotUsageLedger(
        summarySnap && summarySnap.exists ? (summarySnap.data() as Partial<BotUsageLedger>) : null,
        now,
      );

      return {
        usage,
        records,
        retentionDays: BOT_RETENTION_DAYS,
        storageBackend: 'cloud',
        totalStorageBytes,
        lastPurgedCount,
      };
    }
  } catch {
    // Fall through to memory snapshot
  }

  evictMemoryOverflow();
  const records = Array.from(memoryItems.values())
    .map((item) => item.record)
    .filter((r) => matchesOwner(r.ownerUid, ownerFilter))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  const totalStorageBytes = records.reduce((sum, r) => sum + r.fileSizeBytes, 0);

  if (scopedView) {
    return {
      usage: summarizeBotRecordsUsage(records, now),
      records,
      retentionDays: BOT_RETENTION_DAYS,
      totalStorageBytes,
    };
  }

  return {
    usage: normalizeBotUsageLedger(memoryLedger, now),
    records,
    retentionDays: BOT_RETENTION_DAYS,
    storageBackend: 'memory',
    totalStorageBytes,
    lastPurgedCount,
  };
}

export async function getBotAudioBuffer(
  recordId: string,
  ownerFilter?: BotOwnerFilter,
): Promise<{
  buffer: Buffer;
  mimeType: string;
  format: 'mp3' | 'wav';
  filename: string;
} | null> {
  if (!isSafeBotRecordId(recordId)) return null;

  // Fast path: check memory buffer first
  const mem = memoryItems.get(recordId);
  if (mem?.buffer && !isBotRecordExpired(mem.record.createdAtMs)) {
    if (!matchesOwner(mem.record.ownerUid, ownerFilter)) return null;
    return {
      buffer: mem.buffer,
      mimeType: mem.record.mimeType,
      format: mem.record.format,
      filename: buildBotDownloadFilename(mem.record),
    };
  }

  try {
    const services = getAdminServices();
    if (!services) return null;
    const docSnap = await services.db.doc(`${BOT_RECORDS_COLLECTION_PATH}/${recordId}`).get();
    if (!docSnap.exists) return null;
    const rec = deserializeFirestoreRecord(docSnap.id, docSnap.data() as Record<string, unknown>);
    if (!rec || isBotRecordExpired(rec.createdAtMs)) return null;
    if (!matchesOwner(rec.ownerUid, ownerFilter)) return null;

    if (!services.bucket || !rec.storagePath.startsWith('bot-audio/')) {
      return null;
    }

    const file = services.bucket.file(rec.storagePath);
    const [exists] = await file.exists();
    if (!exists) return null;
    const [buffer] = await file.download();

    return {
      buffer,
      mimeType: rec.mimeType,
      format: rec.format,
      filename: buildBotDownloadFilename(rec),
    };
  } catch {
    return null;
  }
}

export async function deleteBotRecord(recordId: string, ownerFilter?: BotOwnerFilter): Promise<boolean> {
  if (!isSafeBotRecordId(recordId)) return false;

  const mem = memoryItems.get(recordId);
  let removed = false;
  if (mem) {
    if (!matchesOwner(mem.record.ownerUid, ownerFilter)) return false;
    removed = memoryItems.delete(recordId);
  }

  try {
    const services = getAdminServices();
    if (services) {
      const docRef = services.db.doc(`${BOT_RECORDS_COLLECTION_PATH}/${recordId}`);
      const snap = await docRef.get();
      if (snap.exists) {
        const data = snap.data() as Record<string, unknown>;
        const recOwner = typeof data.ownerUid === 'string' && data.ownerUid ? data.ownerUid : undefined;
        if (!matchesOwner(recOwner, ownerFilter)) return false;
        const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
        if (services.bucket && storagePath.startsWith('bot-audio/')) {
          try {
            await services.bucket.file(storagePath).delete({ ignoreNotFound: true });
          } catch {
            // ignore missing object
          }
        }
        await docRef.delete();
        removed = true;
      }
    }
  } catch {
    // Ignore cloud error if running on memory fallback
  }

  return removed;
}

/**
 * Deletes all bot archive records, their `bot-audio/*` storage objects, and any
 * owner-scoped director cache entries belonging to `uid` (SEC-007 / PDPA).
 * Loops in batches until no matching documents remain.
 */
export async function deleteUserBotArchive(uid: string): Promise<{
  deletedRecords: number;
  deletedAudioFiles: number;
  deletedDirectCache: number;
}> {
  if (!SAFE_UID_REGEX.test(uid)) {
    return { deletedRecords: 0, deletedAudioFiles: 0, deletedDirectCache: 0 };
  }

  const deletedRecordIds = new Set<string>();
  const deletedDirectKeys = new Set<string>();
  let deletedAudioFiles = 0;

  // 1. In-memory archive records & direct cache
  for (const [id, item] of memoryItems.entries()) {
    if (item.record.ownerUid === uid) {
      memoryItems.delete(id);
      deletedRecordIds.add(id);
      if (item.buffer) deletedAudioFiles += 1;
    }
  }
  for (const [key, entry] of memoryDirectCache.entries()) {
    if (entry.ownerUid === uid) {
      memoryDirectCache.delete(key);
      deletedDirectKeys.add(key);
    }
  }

  // 2. Cloud Firestore + Firebase Storage (loop until empty)
  const services = getAdminServices();
  if (services) {
    let cloudAudioDeleted = 0;
    for (let page = 0; page < 10_000; page += 1) {
      const snap = await services.db
        .collection(BOT_RECORDS_COLLECTION_PATH)
        .where('ownerUid', '==', uid)
        .limit(200)
        .get();
      if (snap.empty) break;

      for (const docSnap of snap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
        if (services.bucket && storagePath.startsWith('bot-audio/')) {
          try {
            await services.bucket.file(storagePath).delete({ ignoreNotFound: true });
            cloudAudioDeleted += 1;
          } catch {
            // Continue deleting metadata even if object was already removed
          }
        }
        await docSnap.ref.delete();
        deletedRecordIds.add(docSnap.id);
      }
      if (snap.docs.length < 200) break;
    }
    if (cloudAudioDeleted > deletedAudioFiles) {
      deletedAudioFiles = cloudAudioDeleted;
    }

    for (let page = 0; page < 10_000; page += 1) {
      const snap = await services.db
        .collection(DIRECT_CACHE_COLLECTION_PATH)
        .where('ownerUid', '==', uid)
        .limit(200)
        .get();
      if (snap.empty) break;

      for (const docSnap of snap.docs) {
        await docSnap.ref.delete();
        deletedDirectKeys.add(docSnap.id);
      }
      if (snap.docs.length < 200) break;
    }
  }

  return {
    deletedRecords: deletedRecordIds.size,
    deletedAudioFiles,
    deletedDirectCache: deletedDirectKeys.size,
  };
}

export async function clearAllBotRecords(): Promise<number> {
  let deletedCount = memoryItems.size;
  memoryItems.clear();

  try {
    const services = getAdminServices();
    if (services) {
      let cloudDeleted = 0;
      // Delete in bounded batches of 100
      for (let round = 0; round < 10; round++) {
        const snap = await services.db
          .collection(BOT_RECORDS_COLLECTION_PATH)
          .limit(100)
          .get();
        if (snap.empty) break;

        for (const docSnap of snap.docs) {
          const data = docSnap.data() as Record<string, unknown>;
          const storagePath = typeof data.storagePath === 'string' ? data.storagePath : '';
          if (services.bucket && storagePath.startsWith('bot-audio/')) {
            try {
              await services.bucket.file(storagePath).delete({ ignoreNotFound: true });
            } catch {
              // ignore
            }
          }
          await docSnap.ref.delete();
          cloudDeleted += 1;
        }
      }
      if (cloudDeleted > deletedCount) {
        deletedCount = cloudDeleted;
      }
    }
  } catch {
    // Memory already cleared
  }

  return deletedCount;
}

export async function resetBotUsageLedger(): Promise<BotUsageLedger> {
  const now = Date.now();
  const empty = createEmptyBotUsageLedger(now);
  memoryLedger = empty;

  try {
    const services = getAdminServices();
    if (services) {
      await services.db
        .doc(BOT_SUMMARY_DOC_PATH)
        .set({ ...empty, updatedAtMs: now }, { merge: false });
    }
  } catch {
    // Memory already reset
  }

  return empty;
}
