import { getCurrentMonthKey } from '../shared/costUtils.ts';
import type { UsageCostSummary } from '../shared/types.ts';

export const BOT_RETENTION_DAYS = 30;
export const BOT_RETENTION_MS = BOT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface BotUsageLedger {
  monthKey: string;
  monthCostUsd: number;
  monthCostThb: number;
  monthCalls: number;
  dayKey: string;
  dayCostThb: number;
  daySpeakCalls: number;
  dayDirectCalls: number;
  totalCostUsd: number;
  totalCostThb: number;
  totalCalls: number;
  speakCalls: number;
  directCalls: number;
  lastCallAtMs: number;
  lastCallAction: string;
  lastCallModel: string;
  lastCallUsd: number;
  lastCallThb: number;
  lastCallSource: 'mcp' | 'api' | '';
}

export interface BotHistoryRecord {
  id: string;
  title: string;
  text: string;
  textPreview: string;
  voiceUsed: string;
  modelUsed: string;
  language: string;
  emotion: string;
  style: string;
  format: 'mp3' | 'wav';
  mimeType: string;
  durationSec: number;
  fileSizeBytes: number;
  storagePath: string;
  source: 'mcp' | 'api';
  usage: UsageCostSummary;
  createdAtMs: number;
  expiresAtMs: number;
  hasAudio: boolean;
  /** Fingerprint of the generation inputs; identical requests reuse this file. */
  requestHash?: string;
  /** Account or virtual on-behalf-of owner who generated this record (absent for legacy owner records). */
  ownerUid?: string;
  /** ID of the personal or service API key that created this record, if any. */
  apiKeyId?: string;
}

export interface BotHistoryResponse {
  usage: BotUsageLedger;
  records: BotHistoryRecord[];
  retentionDays: number;
  storageBackend?: 'cloud' | 'memory';
  totalStorageBytes: number;
  lastPurgedCount?: number;
}

const SAFE_BOT_ID_REGEX = /^[a-zA-Z0-9_-]{4,100}$/;

export function isSafeBotRecordId(id: string | undefined | null): id is string {
  return typeof id === 'string' && SAFE_BOT_ID_REGEX.test(id);
}

export function isBotRecordExpired(
  createdAtMs: number,
  nowMs: number = Date.now(),
  retentionMs: number = BOT_RETENTION_MS,
): boolean {
  if (!Number.isFinite(createdAtMs) || createdAtMs <= 0) return true;
  return nowMs - createdAtMs >= retentionMs;
}

export function getDaysRemainingBeforePurge(
  createdAtMs: number,
  nowMs: number = Date.now(),
  retentionDays: number = BOT_RETENTION_DAYS,
): number {
  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  const remainingMs = createdAtMs + retentionMs - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.min(retentionDays, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/** Calendar day in Thai time (UTC+7), e.g. "2026-12-14". */
export function getBangkokDayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function createEmptyBotUsageLedger(nowMs: number = Date.now()): BotUsageLedger {
  return {
    monthKey: getCurrentMonthKey(new Date(nowMs)),
    monthCostUsd: 0,
    monthCostThb: 0,
    monthCalls: 0,
    dayKey: getBangkokDayKey(nowMs),
    dayCostThb: 0,
    daySpeakCalls: 0,
    dayDirectCalls: 0,
    totalCostUsd: 0,
    totalCostThb: 0,
    totalCalls: 0,
    speakCalls: 0,
    directCalls: 0,
    lastCallAtMs: 0,
    lastCallAction: '',
    lastCallModel: '',
    lastCallUsd: 0,
    lastCallThb: 0,
    lastCallSource: '',
  };
}

export function normalizeBotUsageLedger(
  raw: Partial<BotUsageLedger> | null | undefined,
  nowMs: number = Date.now(),
): BotUsageLedger {
  const currentMonth = getCurrentMonthKey(new Date(nowMs));
  const base = createEmptyBotUsageLedger(nowMs);
  if (!raw || typeof raw !== 'object') return base;

  const sameMonth = raw.monthKey === currentMonth;
  const currentDay = getBangkokDayKey(nowMs);
  const sameDay = raw.dayKey === currentDay;
  return {
    monthKey: currentMonth,
    monthCostUsd: sameMonth ? Math.max(0, Number(raw.monthCostUsd) || 0) : 0,
    monthCostThb: sameMonth ? Math.max(0, Number(raw.monthCostThb) || 0) : 0,
    monthCalls: sameMonth ? Math.max(0, Math.round(Number(raw.monthCalls) || 0)) : 0,
    dayKey: currentDay,
    dayCostThb: sameDay ? Math.max(0, Number(raw.dayCostThb) || 0) : 0,
    daySpeakCalls: sameDay ? Math.max(0, Math.round(Number(raw.daySpeakCalls) || 0)) : 0,
    dayDirectCalls: sameDay ? Math.max(0, Math.round(Number(raw.dayDirectCalls) || 0)) : 0,
    totalCostUsd: Math.max(0, Number(raw.totalCostUsd) || 0),
    totalCostThb: Math.max(0, Number(raw.totalCostThb) || 0),
    totalCalls: Math.max(0, Math.round(Number(raw.totalCalls) || 0)),
    speakCalls: Math.max(0, Math.round(Number(raw.speakCalls) || 0)),
    directCalls: Math.max(0, Math.round(Number(raw.directCalls) || 0)),
    lastCallAtMs: Math.max(0, Number(raw.lastCallAtMs) || 0),
    lastCallAction: typeof raw.lastCallAction === 'string' ? raw.lastCallAction.slice(0, 32) : '',
    lastCallModel: typeof raw.lastCallModel === 'string' ? raw.lastCallModel.slice(0, 64) : '',
    lastCallUsd: Math.max(0, Number(raw.lastCallUsd) || 0),
    lastCallThb: Math.max(0, Number(raw.lastCallThb) || 0),
    lastCallSource: raw.lastCallSource === 'mcp' || raw.lastCallSource === 'api' ? raw.lastCallSource : '',
  };
}

export function applyBotUsageToLedger(
  prev: BotUsageLedger,
  usage: UsageCostSummary,
  source: 'mcp' | 'api',
  kind: 'speak' | 'direct',
  nowMs: number = Date.now(),
): BotUsageLedger {
  const normalized = normalizeBotUsageLedger(prev, nowMs);
  const addUsd = Math.max(0, Number(usage.estimatedCostUsd) || 0);
  const addThb = Math.max(0, Number(usage.estimatedCostThb) || 0);

  return {
    ...normalized,
    monthCostUsd: normalized.monthCostUsd + addUsd,
    monthCostThb: normalized.monthCostThb + addThb,
    monthCalls: normalized.monthCalls + 1,
    dayCostThb: normalized.dayCostThb + addThb,
    daySpeakCalls: normalized.daySpeakCalls + (kind === 'speak' ? 1 : 0),
    dayDirectCalls: normalized.dayDirectCalls + (kind === 'direct' ? 1 : 0),
    totalCostUsd: normalized.totalCostUsd + addUsd,
    totalCostThb: normalized.totalCostThb + addThb,
    totalCalls: normalized.totalCalls + 1,
    speakCalls: normalized.speakCalls + (kind === 'speak' ? 1 : 0),
    directCalls: normalized.directCalls + (kind === 'direct' ? 1 : 0),
    lastCallAtMs: nowMs,
    lastCallAction: usage.action || (kind === 'speak' ? 'generate' : 'direct'),
    lastCallModel: usage.model || '',
    lastCallUsd: addUsd,
    lastCallThb: addThb,
    lastCallSource: source,
  };
}

/**
 * Builds a scoped BotUsageLedger strictly from the caller's own records (SEC-001),
 * never touching the platform-wide `botArchive/summary` document.
 */
export function summarizeBotRecordsUsage(
  records: readonly BotHistoryRecord[],
  nowMs: number = Date.now(),
): BotUsageLedger {
  const currentMonth = getCurrentMonthKey(new Date(nowMs));
  const currentDay = getBangkokDayKey(nowMs);
  const out = createEmptyBotUsageLedger(nowMs);

  let latestRec: BotHistoryRecord | null = null;
  for (const rec of records) {
    const addUsd = Math.max(0, Number(rec.usage?.estimatedCostUsd) || 0);
    const addThb = Math.max(0, Number(rec.usage?.estimatedCostThb) || 0);
    const isDirect = rec.usage?.action === 'direct';

    out.totalCostUsd += addUsd;
    out.totalCostThb += addThb;
    out.totalCalls += 1;
    if (isDirect) out.directCalls += 1;
    else out.speakCalls += 1;

    if (getCurrentMonthKey(new Date(rec.createdAtMs)) === currentMonth) {
      out.monthCostUsd += addUsd;
      out.monthCostThb += addThb;
      out.monthCalls += 1;
    }

    if (getBangkokDayKey(rec.createdAtMs) === currentDay) {
      out.dayCostThb += addThb;
      if (isDirect) out.dayDirectCalls += 1;
      else out.daySpeakCalls += 1;
    }

    if (!latestRec || rec.createdAtMs > latestRec.createdAtMs) {
      latestRec = rec;
    }
  }

  if (latestRec) {
    out.lastCallAtMs = latestRec.createdAtMs;
    out.lastCallAction = latestRec.usage?.action || 'generate';
    out.lastCallModel = latestRec.usage?.model || latestRec.modelUsed || '';
    out.lastCallUsd = Math.max(0, Number(latestRec.usage?.estimatedCostUsd) || 0);
    out.lastCallThb = Math.max(0, Number(latestRec.usage?.estimatedCostThb) || 0);
    out.lastCallSource = latestRec.source;
  }

  return out;
}

/** Firestore document for a bot record; `expiresAt` (a Date) drives the Firestore TTL policy. */
export function toFirestoreBotRecord(record: BotHistoryRecord): Record<string, unknown> {
  return { ...record, expiresAt: new Date(record.expiresAtMs) };
}

export function buildBotRecordTitle(text: string, voiceUsed: string): string {
  const clean = text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return `Bot Audio (${voiceUsed || 'Voice'})`;
  }
  return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean;
}

export function buildBotDownloadFilename(record: Pick<BotHistoryRecord, 'id' | 'voiceUsed' | 'format'>): string {
  const safeVoice = (record.voiceUsed || 'voice')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'voice';
  const safeId = record.id.replace(/[^a-zA-Z0-9_-]+/g, '').slice(-10) || 'clip';
  const ext = record.format === 'wav' ? 'wav' : 'mp3';
  return `voxcraft-bot-${safeVoice}-${safeId}.${ext}`;
}
