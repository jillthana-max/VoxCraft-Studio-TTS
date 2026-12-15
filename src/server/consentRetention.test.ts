import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSENT_RETENTION_MS,
  computePurgeAfterMs,
  isRetentionExpired,
  runRetentionCleanup,
} from './consentRetention.ts';
import type { VoiceRecord } from './voiceOwnership.ts';
import type { LegalAcceptanceRecord } from './legalStore.ts';

test('isRetentionExpired keeps deleted voice evidence for a full year before expiring', () => {
  const deletedAtMs = Date.parse('2026-12-15T00:00:00Z');
  const purgeAfterMs = computePurgeAfterMs(deletedAtMs);
  assert.equal(purgeAfterMs, deletedAtMs + CONSENT_RETENTION_MS);

  // Active (not deleted) voice never expires
  assert.equal(isRetentionExpired({}, deletedAtMs + CONSENT_RETENTION_MS * 2), false);

  // 1 ms before 1 year: still retained
  assert.equal(isRetentionExpired({ deletedAtMs, purgeAfterMs }, deletedAtMs + CONSENT_RETENTION_MS - 1), false);

  // Exactly 1 year: expired
  assert.equal(isRetentionExpired({ deletedAtMs, purgeAfterMs }, deletedAtMs + CONSENT_RETENTION_MS), true);

  // Legacy soft-deleted record without explicit purgeAfterMs falls back to deletedAtMs + 1 year
  assert.equal(isRetentionExpired({ deletedAtMs }, deletedAtMs + CONSENT_RETENTION_MS - 1000), false);
  assert.equal(isRetentionExpired({ deletedAtMs }, deletedAtMs + CONSENT_RETENTION_MS + 1000), true);
});

test('runRetentionCleanup deletes expired consent audio, voice docs, and deleted legal acceptances', async () => {
  const t0 = Date.parse('2025-01-01T00:00:00Z');
  const now = t0 + CONSENT_RETENTION_MS + 10_000;

  const voices: VoiceRecord[] = [
    {
      voiceRef: 'voice_expired',
      ownerUid: 'u1',
      kind: 'replicated',
      displayName: 'Expired',
      createdAtMs: t0 - 5000,
      consentStoragePath: 'consent/u1/voice_expired.audio',
      deletedAtMs: t0,
      purgeAfterMs: t0 + CONSENT_RETENTION_MS,
    },
    {
      // Not yet expired — defense-in-depth must skip even if returned by query
      voiceRef: 'voice_still_retained',
      ownerUid: 'u1',
      kind: 'replicated',
      displayName: 'Retained',
      createdAtMs: now - 1000,
      consentStoragePath: 'consent/u1/voice_still_retained.audio',
      deletedAtMs: now - 1000,
      purgeAfterMs: now - 1000 + CONSENT_RETENTION_MS,
    },
    {
      // Active voice — must never be purged
      voiceRef: 'voice_active',
      ownerUid: 'u2',
      kind: 'replicated',
      displayName: 'Active',
      createdAtMs: t0,
      consentStoragePath: 'consent/u2/voice_active.audio',
    },
  ];

  const acceptances: LegalAcceptanceRecord[] = [
    {
      uid: 'u1',
      termsVersion: '2026-12-15-draft',
      updatedAtMs: t0,
      deletedAtMs: t0,
      purgeAfterMs: t0 + CONSENT_RETENTION_MS,
    },
  ];

  const deletedFiles: string[] = [];
  const deletedVoiceDocs: string[] = [];
  const deletedAcceptances: string[] = [];

  const result = await runRetentionCleanup(
    {
      listExpiredDeletedVoices: async () => voices,
      deleteConsentFile: async (p) => {
        deletedFiles.push(p);
        return true;
      },
      hardDeleteVoice: async (ref) => {
        deletedVoiceDocs.push(ref);
      },
      listExpiredLegalAcceptances: async () => acceptances,
      hardDeleteLegalAcceptance: async (uid) => {
        deletedAcceptances.push(uid);
      },
    },
    now,
  );

  assert.deepEqual(deletedFiles, ['consent/u1/voice_expired.audio']);
  assert.deepEqual(deletedVoiceDocs, ['voice_expired']);
  assert.deepEqual(deletedAcceptances, ['u1']);
  assert.equal(result.purgedVoices, 1);
  assert.equal(result.purgedConsentFiles, 1);
  assert.equal(result.purgedAcceptances, 1);
  assert.deepEqual(result.errors, []);
});

test('runRetentionCleanup keeps voice doc if deleting consent audio fails so next run retries', async () => {
  const t0 = Date.parse('2025-01-01T00:00:00Z');
  const now = t0 + CONSENT_RETENTION_MS + 1000;
  const deletedVoiceDocs: string[] = [];

  const result = await runRetentionCleanup(
    {
      listExpiredDeletedVoices: async () => [
        {
          voiceRef: 'voice_fail',
          ownerUid: 'u1',
          kind: 'replicated',
          displayName: 'Fail',
          createdAtMs: t0,
          consentStoragePath: 'consent/u1/voice_fail.audio',
          deletedAtMs: t0,
          purgeAfterMs: t0 + CONSENT_RETENTION_MS,
        },
      ],
      deleteConsentFile: async () => {
        throw new Error('storage temporarily unavailable');
      },
      hardDeleteVoice: async (ref) => {
        deletedVoiceDocs.push(ref);
      },
      listExpiredLegalAcceptances: async () => [],
      hardDeleteLegalAcceptance: async () => {},
    },
    now,
  );

  assert.deepEqual(deletedVoiceDocs, []);
  assert.equal(result.purgedVoices, 0);
  assert.equal(result.errors.length, 1);
});
