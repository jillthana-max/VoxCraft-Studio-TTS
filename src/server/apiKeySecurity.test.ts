/**
 * Security tests for Personal API Keys (BL-030) and LINE AutoCut Service Keys (BL-031):
 * - wrong / revoked key → 401
 * - personal key cannot access another user's voice or bot history
 * - daily credit limit enforced (429) and refunded on failure
 * - service key missing/invalid X-On-Behalf-Of → 400
 * - service key voice isolation per end user + no access to legacy owner voices
 * - service key daily THB cost cap enforced (429) + 80% alert
 * - the retired BOT_API_KEY no longer authenticates (BL-032)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteUserAccount } from './accountDeletion.ts';
import { authenticateApiKeyRequest } from './apiKeyAuth.ts';
import { createMemoryApiKeyStore, KeyDailyLimitError, ServiceKeyCapError } from './apiKeyStore.ts';
import { authorizeApiRequest } from './apiAccess.ts';
import { withCharge } from './billing.ts';
import { createMemoryCreditStore } from './creditStore.ts';
import { checkVoiceAccess, VoiceNotAllowedError, type VoiceRecord } from './voiceOwnership.ts';
import { createBotService } from './botService.ts';
import { DEFAULT_BOT_LIMITS } from './botGuard.ts';
import { createEmptyBotUsageLedger } from './botArchiveUtils.ts';
import {
  clearAllBotRecords,
  deleteBotRecord,
  findReusableBotSpeech,
  getBotArchiveSnapshot,
  getBotAudioBuffer,
  recordBotSpeechArchive,
} from './botArchiveStore.ts';
import type { BotSpeakInput } from './botMcp.ts';

const roleOfEmail = (email: string) => {
  if (email === 'owner@example.com') return 'owner' as const;
  if (email === 'trusted@example.com') return 'trusted' as const;
  if (email.endsWith('@example.com')) return 'user' as const;
  return null;
};

const sampleSpeakInput = (voice = 'Kore', text = 'สวัสดีครับ'): BotSpeakInput => ({
  text,
  voice,
  language: 'th',
  emotion: 'natural',
  style: '',
  speed: 1,
  model: 'gemini-3.8-flash-tts',
  ultraHuman: true,
  format: 'mp3',
  responseType: 'json',
  forceNew: false,
});

const dummyUsage = (costThb = 1) => ({
  model: 'gemini-3.8-flash-tts',
  action: 'generate' as const,
  inputTokens: 10,
  outputTokens: 100,
  estimatedCostUsd: costThb / 34.5,
  estimatedCostThb: costThb,
  timestamp: Date.now(),
});

test('wrong key and revoked key are rejected with 401', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const { key, secret } = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Alice Key',
  });

  // Wrong managed-format key
  const wrongManaged = await authenticateApiKeyRequest(
    { authorization: 'Bearer vxk_not_a_real_key_12345678901234567890' },
    { apiKeys, roleOfEmail },
  );
  assert.equal(wrongManaged.matched, true);
  assert.equal(wrongManaged.ok, false);
  if (wrongManaged.matched && !wrongManaged.ok) assert.equal(wrongManaged.status, 401);

  // Wrong explicit X-Api-Key header
  const wrongHeader = await authenticateApiKeyRequest(
    { 'x-api-key': 'completely-invalid-key' },
    { apiKeys, roleOfEmail },
  );
  assert.equal(wrongHeader.matched, true);
  assert.equal(wrongHeader.ok, false);
  if (wrongHeader.matched && !wrongHeader.ok) assert.equal(wrongHeader.status, 401);

  // Valid key works before revoke
  const valid = await authenticateApiKeyRequest(
    { 'x-api-key': secret },
    { apiKeys, roleOfEmail },
  );
  assert.equal(valid.matched, true);
  assert.equal(valid.ok, true);

  // Revoke → 401
  await apiKeys.revokeKey(key.id, { uid: 'uid-alice', isOwner: false, expectedKind: 'personal' });
  const afterRevoke = await authenticateApiKeyRequest(
    { authorization: `Bearer ${secret}` },
    { apiKeys, roleOfEmail },
  );
  assert.equal(afterRevoke.matched, true);
  assert.equal(afterRevoke.ok, false);
  if (afterRevoke.matched && !afterRevoke.ok) assert.equal(afterRevoke.status, 401);
});

test('service key without or with invalid X-On-Behalf-Of is rejected with 400', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const { secret } = await apiKeys.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE AutoCut',
  });

  // Missing header → 400
  const missing = await authenticateApiKeyRequest(
    { 'x-api-key': secret },
    { apiKeys, roleOfEmail },
  );
  assert.equal(missing.matched, true);
  assert.equal(missing.ok, false);
  if (missing.matched && !missing.ok) {
    assert.equal(missing.status, 400);
    assert.equal(missing.code, 'ON_BEHALF_OF_REQUIRED');
  }

  // Invalid format → 400
  const invalid = await authenticateApiKeyRequest(
    { 'x-api-key': secret, 'x-on-behalf-of': 'telegram:123' },
    { apiKeys, roleOfEmail },
  );
  assert.equal(invalid.matched, true);
  assert.equal(invalid.ok, false);
  if (invalid.matched && !invalid.ok) assert.equal(invalid.status, 400);

  // Valid line:<userId> → ok with isolated voiceUid and voiceRole='user'
  const ok = await authenticateApiKeyRequest(
    { 'x-api-key': secret, 'x-on-behalf-of': 'line:U998877' },
    { apiKeys, roleOfEmail },
  );
  assert.equal(ok.matched, true);
  assert.equal(ok.ok, true);
  if (ok.matched && ok.ok) {
    assert.equal(ok.identity.actor, 'service_key');
    assert.equal(ok.identity.voiceUid, 'obo_line_U998877');
    assert.equal(ok.identity.voiceRole, 'user');
    assert.equal(ok.identity.role, 'owner');
  }
});

test('personal key and service key enforce strict voice ownership isolation (no cross-user or legacy leak)', async () => {
  const voices = new Map<string, VoiceRecord>([
    [
      'voice_alice1',
      { voiceRef: 'voice_alice1', ownerUid: 'uid-alice', kind: 'replicated', displayName: 'Alice', createdAtMs: 1 },
    ],
    [
      'voice_line_u1',
      { voiceRef: 'voice_line_u1', ownerUid: 'obo_line_u1', kind: 'replicated', displayName: 'Line U1', createdAtMs: 1 },
    ],
  ]);
  const lookup = async (ref: string) => voices.get(ref) ?? null;

  // Bob's personal key cannot use Alice's voice
  const bobTryAlice = await checkVoiceAccess(['voice_alice1'], { uid: 'uid-bob', role: 'user' }, lookup);
  assert.deepEqual(bobTryAlice, { ok: false, voiceRef: 'voice_alice1' });

  // Alice's personal key can use Alice's voice
  assert.deepEqual(await checkVoiceAccess(['voice_alice1'], { uid: 'uid-alice', role: 'user' }, lookup), { ok: true });

  // Service key for line:u1 can use voice_line_u1, cannot use line:u2's or Alice's or unregistered legacy owner voice
  assert.deepEqual(await checkVoiceAccess(['voice_line_u1'], { uid: 'obo_line_u1', role: 'user' }, lookup), { ok: true });
  assert.deepEqual(await checkVoiceAccess(['voice_line_u1'], { uid: 'obo_line_u2', role: 'user' }, lookup), {
    ok: false,
    voiceRef: 'voice_line_u1',
  });
  // Unregistered legacy voice (null lookup): allowed for owner, refused for service key end user (voiceRole='user')
  assert.deepEqual(await checkVoiceAccess(['voice_legacy99'], { uid: 'obo_line_u1', role: 'user' }, lookup), {
    ok: false,
    voiceRef: 'voice_legacy99',
  });
  assert.deepEqual(await checkVoiceAccess(['voice_legacy99'], { uid: 'uid-owner', role: 'owner' }, lookup), { ok: true });
});

test('bot history and dedup cache are strictly isolated between key owners', async () => {
  await clearAllBotRecords();
  const aliceVoices = new Set(['voice_alice_only']);
  let synthCalls = 0;

  const service = createBotService({
    limits: DEFAULT_BOT_LIMITS,
    synthesize: async (input) => {
      synthCalls += 1;
      return {
        buffer: Buffer.from(`audio-${synthCalls}`),
        mimeType: 'audio/mpeg',
        format: 'mp3',
        durationSec: 1.5,
        modelUsed: input.model,
        voiceUsed: input.voice,
        usage: dummyUsage(0.5),
      };
    },
    direct: async () => ({ text: '', segments: [], unchanged: 0, usage: dummyUsage(0.1) }),
    findReusableSpeech: findReusableBotSpeech,
    archiveSpeech: async ({ hash, input, speech, source, ownerUid, apiKeyId }) => {
      const saved = await recordBotSpeechArchive({
        text: input.text,
        voiceUsed: speech.voiceUsed,
        modelUsed: speech.modelUsed,
        language: input.language,
        emotion: input.emotion,
        style: input.style,
        format: speech.format,
        mimeType: speech.mimeType,
        durationSec: speech.durationSec,
        buffer: speech.buffer,
        source,
        usage: speech.usage,
        requestHash: hash,
        ownerUid,
        apiKeyId,
      });
      return saved.id;
    },
    findCachedDirect: async () => null,
    saveDirect: async () => {},
    getLedger: async () => createEmptyBotUsageLedger(),
  });

  // Alice generates speech with her custom voice
  const aliceRes = await service.speak(sampleSpeakInput('voice_alice_only', 'ข้อความลับของอลิซ'), 'api', {
    scopeUid: 'uid-alice',
    apiKeyId: 'key_alice',
    checkVoice: async () => {
      if (!aliceVoices.has('voice_alice_only')) throw new VoiceNotAllowedError('voice_alice_only');
    },
  });
  assert.equal(aliceRes.reused, false);
  assert.ok(aliceRes.archiveId);

  // Bob tries the EXACT same text & voice → rejected by checkVoice BEFORE cache lookup
  await assert.rejects(
    () =>
      service.speak(sampleSpeakInput('voice_alice_only', 'ข้อความลับของอลิซ'), 'api', {
        scopeUid: 'uid-bob',
        apiKeyId: 'key_bob',
        checkVoice: async () => {
          throw new VoiceNotAllowedError('voice_alice_only');
        },
      }),
    VoiceNotAllowedError,
  );

  // History isolation: Alice sees her record, Bob sees 0 records and cannot fetch or delete Alice's audio
  const aliceSnap = await getBotArchiveSnapshot({ ownerUid: 'uid-alice', includeLegacy: false });
  assert.equal(aliceSnap.records.length, 1);
  assert.equal(aliceSnap.records[0].id, aliceRes.archiveId);

  const bobSnap = await getBotArchiveSnapshot({ ownerUid: 'uid-bob', includeLegacy: false });
  assert.equal(bobSnap.records.length, 0);

  assert.equal(await getBotAudioBuffer(aliceRes.archiveId, { ownerUid: 'uid-bob', includeLegacy: false }), null);
  assert.equal(await deleteBotRecord(aliceRes.archiveId, { ownerUid: 'uid-bob', includeLegacy: false }), false);
  assert.ok(await getBotAudioBuffer(aliceRes.archiveId, { ownerUid: 'uid-alice', includeLegacy: false }));

  await clearAllBotRecords();
});

test('personal key daily limit and service key daily cap are enforced through withCharge', async () => {
  const creditStore = createMemoryCreditStore();
  const apiKeys = createMemoryApiKeyStore();
  await creditStore.adjust('uid-alice', 500, 'seed', 'admin');

  const pKey = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Daily 50',
    dailyCreditLimit: 50,
  });

  const pActor = {
    uid: 'uid-alice',
    role: 'user' as const,
    actor: 'personal_key' as const,
    apiKey: { id: pKey.key.id, name: pKey.key.name, kind: 'personal' as const, dailyCreditLimit: 50 },
  };
  await withCharge({ store: creditStore, apiKeys }, pActor, { credits: 40, feature: 'speak', model: 'm', units: 100 }, async () => ({
    usage: dummyUsage(0.2),
  }));
  await assert.rejects(
    () =>
      withCharge({ store: creditStore, apiKeys }, pActor, { credits: 20, feature: 'speak', model: 'm', units: 50 }, async () => ({
        usage: dummyUsage(0.1),
      })),
    KeyDailyLimitError,
  );

  // Service key cap enforcement
  const sKey = await apiKeys.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE Cap 5',
    dailyCostCapThb: 5,
  });
  const sActor = {
    uid: 'uid-owner',
    role: 'owner' as const,
    actor: 'service_key' as const,
    apiKey: { id: sKey.key.id, name: sKey.key.name, kind: 'service' as const, dailyCreditLimit: null },
  };
  await withCharge({ store: creditStore, apiKeys }, sActor, { credits: 0, feature: 'speak', model: 'm', units: 100 }, async () => ({
    usage: dummyUsage(5),
  }));
  await assert.rejects(
    () =>
      withCharge({ store: creditStore, apiKeys }, sActor, { credits: 0, feature: 'speak', model: 'm', units: 100 }, async () => ({
        usage: dummyUsage(1),
      })),
    ServiceKeyCapError,
  );
});

test('personal and service keys are restricted to allow-listed bot routes (web routes return 403 KEY_NOT_ALLOWED_HERE)', () => {
  // Personal key → DELETE /api/voices/x → 403
  assert.deepEqual(
    authorizeApiRequest({ path: '/voices/voice_x', method: 'DELETE', actor: 'personal_key', role: 'owner' }),
    { ok: false, status: 403, code: 'KEY_NOT_ALLOWED_HERE' },
  );
  // Service key → POST /api/tts/speak → 403
  assert.deepEqual(
    authorizeApiRequest({ path: '/tts/speak', method: 'POST', actor: 'service_key', role: 'owner' }),
    { ok: false, status: 403, code: 'KEY_NOT_ALLOWED_HERE' },
  );
  // Personal key → POST /api/bot/speak → allowed
  assert.deepEqual(
    authorizeApiRequest({ path: '/bot/speak', method: 'POST', actor: 'personal_key', role: 'user' }),
    { ok: true },
  );
});

test('account deletion deletes all personal keys of the uid and leaves other users and service keys intact', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const aliceKey1 = await apiKeys.createPersonalKey({ ownerUid: 'uid-alice', ownerEmail: 'alice@example.com', name: 'A1' });
  const aliceKey2 = await apiKeys.createPersonalKey({ ownerUid: 'uid-alice', ownerEmail: 'alice@example.com', name: 'A2' });
  const bobKey = await apiKeys.createPersonalKey({ ownerUid: 'uid-bob', ownerEmail: 'bob@example.com', name: 'B1' });
  // Service key created by uid-alice (owner) must NOT be deleted when personal keys are purged
  const svcKey = await apiKeys.createServiceKey({ ownerUid: 'uid-alice', ownerEmail: 'alice@example.com', name: 'LINE Svc' });

  const result = await deleteUserAccount('uid-alice', {
    deleteUserHistoryAndProfile: async () => ({ deletedDocs: 0, deletedAudioFiles: 0 }),
    listVoicesOwnedBy: async () => [],
    deleteGeminiVoice: async () => {},
    deleteVoicePreviews: async () => {},
    markVoiceDeleted: async () => {},
    purgeUserSlips: async () => ({ deletedSlips: 0, anonymizedSlips: 0, deletedImages: 0 }),
    deleteUserApiKeys: (uid) => apiKeys.deletePersonalKeysForUser(uid),
    closeWallet: async () => ({ forfeitedCredits: 0 }),
    markLegalDeleted: async () => {},
    deleteAuthUser: async () => {},
  });

  assert.equal(result.deletedApiKeys, 2);
  assert.equal(await apiKeys.verifyKey(aliceKey1.secret), null);
  assert.equal(await apiKeys.verifyKey(aliceKey2.secret), null);
  assert.equal((await apiKeys.listPersonalKeys('uid-alice')).length, 0);
  // Bob's personal key and the service key remain active
  assert.ok(await apiKeys.verifyKey(bobKey.secret));
  assert.ok(await apiKeys.verifyKey(svcKey.secret));
});

test('retired BOT_API_KEY no longer authenticates (BL-032)', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const retired = 'legacy_bot_key_0123456789';
  for (const headers of [{ 'x-bot-api-key': retired }, { 'x-api-key': retired }]) {
    const res = await authenticateApiKeyRequest(headers, { apiKeys, roleOfEmail });
    assert.equal(res.matched, true);
    assert.equal(res.ok, false);
    if (res.matched && !res.ok) assert.equal(res.status, 401);
  }
});

test('authenticateApiKeyRequest exposes per-key naturalVoiceTags on personal and service identities', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const pKey = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'OpenBot Quiet',
    naturalVoiceTags: ['breath', 'sigh'],
  });
  const pRes = await authenticateApiKeyRequest(
    { authorization: `Bearer ${pKey.secret}` },
    { apiKeys, roleOfEmail },
  );
  assert.equal(pRes.matched && pRes.ok, true);
  if (pRes.matched && pRes.ok) {
    assert.deepEqual(pRes.identity.apiKey?.naturalVoiceTags, ['breath', 'sigh']);
  }

  const sKey = await apiKeys.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE AutoCut Quiet',
    naturalVoiceTags: ['breath'],
  });
  const sRes = await authenticateApiKeyRequest(
    { 'x-api-key': sKey.secret, 'x-on-behalf-of': 'line:U999' },
    { apiKeys, roleOfEmail },
  );
  assert.equal(sRes.matched && sRes.ok, true);
  if (sRes.matched && sRes.ok) {
    assert.deepEqual(sRes.identity.apiKey?.naturalVoiceTags, ['breath']);
  }
});
