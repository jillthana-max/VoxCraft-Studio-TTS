/**
 * Consent & voice evidence retention (BL-041, spec §5.12):
 * After a user deletes a voice (or their account), keep the consent audio and voice record
 * for 1 year, then automatically purge both.
 */
import type { VoiceRecord } from './voiceOwnership.ts';
import type { LegalAcceptanceRecord } from './legalStore.ts';

export const CONSENT_RETENTION_DAYS = 365;
export const CONSENT_RETENTION_MS = CONSENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const DEFAULT_CLEANUP_INTERVAL_MS = 12 * 60 * 60 * 1000;

export function computePurgeAfterMs(deletedAtMs: number, retentionMs = CONSENT_RETENTION_MS): number {
  return deletedAtMs + retentionMs;
}

export function isRetentionExpired(
  rec: { deletedAtMs?: number; purgeAfterMs?: number },
  nowMs = Date.now(),
  retentionMs = CONSENT_RETENTION_MS,
): boolean {
  if (!rec.deletedAtMs || rec.deletedAtMs <= 0) return false;
  const purgeAt = rec.purgeAfterMs && rec.purgeAfterMs > 0 ? rec.purgeAfterMs : rec.deletedAtMs + retentionMs;
  return nowMs >= purgeAt;
}

export interface RetentionCleanupDeps {
  listExpiredDeletedVoices(nowMs: number): Promise<VoiceRecord[]>;
  /** Deletes a consent audio object from Storage; returns true if deleted, false if already missing. */
  deleteConsentFile(storagePath: string): Promise<boolean>;
  hardDeleteVoice(voiceRef: string): Promise<void>;
  listExpiredLegalAcceptances(nowMs: number): Promise<LegalAcceptanceRecord[]>;
  hardDeleteLegalAcceptance(uid: string): Promise<void>;
}

export interface RetentionCleanupResult {
  ranAtMs: number;
  purgedVoices: number;
  purgedConsentFiles: number;
  purgedAcceptances: number;
  errors: string[];
}

export async function runRetentionCleanup(
  deps: RetentionCleanupDeps,
  nowMs = Date.now(),
): Promise<RetentionCleanupResult> {
  const result: RetentionCleanupResult = {
    ranAtMs: nowMs,
    purgedVoices: 0,
    purgedConsentFiles: 0,
    purgedAcceptances: 0,
    errors: [],
  };

  const voices = await deps.listExpiredDeletedVoices(nowMs);
  for (const voice of voices) {
    // Defense in depth: never purge an active or unexpired record
    if (!isRetentionExpired(voice, nowMs)) continue;
    try {
      if (voice.consentStoragePath) {
        const removed = await deps.deleteConsentFile(voice.consentStoragePath);
        if (removed) result.purgedConsentFiles += 1;
      }
      await deps.hardDeleteVoice(voice.voiceRef);
      result.purgedVoices += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`voice:${voice.voiceRef}: ${msg}`);
    }
  }

  const acceptances = await deps.listExpiredLegalAcceptances(nowMs);
  for (const acc of acceptances) {
    if (!isRetentionExpired(acc, nowMs)) continue;
    try {
      await deps.hardDeleteLegalAcceptance(acc.uid);
      result.purgedAcceptances += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`legal:${acc.uid}: ${msg}`);
    }
  }

  return result;
}

let retentionTimerStarted = false;

/**
 * Starts a non-blocking retention cleanup on server start and every 12 hours.
 * Combined with the owner-only `POST /api/admin/retention/cleanup` endpoint (usable by
 * Cloud Scheduler on scale-to-zero Cloud Run instances), expired consent evidence is
 * purged reliably without needing extra infrastructure.
 */
export function startRetentionCleanupScheduler(
  runCleanup: () => Promise<RetentionCleanupResult>,
  intervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
): void {
  if (retentionTimerStarted) return;
  retentionTimerStarted = true;
  const exec = () => {
    void runCleanup()
      .then((r) => {
        if (r.purgedVoices > 0 || r.purgedAcceptances > 0 || r.errors.length > 0) {
          console.log(
            `[retention] purged voices=${r.purgedVoices} consentFiles=${r.purgedConsentFiles} acceptances=${r.purgedAcceptances} errors=${r.errors.length}`,
          );
        }
      })
      .catch((err) => {
        console.error('[retention] cleanup failed:', err instanceof Error ? err.message : err);
      });
  };
  setTimeout(exec, 5_000).unref();
  setInterval(exec, intervalMs).unref();
}
