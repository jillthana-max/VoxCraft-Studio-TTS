import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createEmptyBotUsageLedger,
  summarizeBotRecordsUsage,
  type BotUsageLedger,
} from './botArchiveUtils.ts';
import {
  DEFAULT_API_KEY_DAILY_SPEAK_LIMIT,
  parseBotLimits,
  parsePersonalKeyDailyLimit,
} from './botGuard.ts';
import {
  createMemoryApiKeyStore,
  KeyDailyRequestLimitError,
} from './apiKeyStore.ts';
import {
  createMemoryCreditStore,
  InsufficientCreditsError,
} from './creditStore.ts';
import { isFreeRole, withCharge, type BillingActor } from './billing.ts';
import {
  BotLimitError,
  createBotService,
  shouldApplyGlobalBotLimits,
  type BotServiceDeps,
  type GeneratedSpeech,
} from './botService.ts';
import { botSpeakBillableChars, type BotSpeakInput } from './botMcp.ts';
import { naturalizeBillableChars } from './naturalVoice.ts';
import { DEFAULT_PRICING, quoteDirect, quoteSpeak } from '../shared/pricing.ts';
import type { UsageCostSummary } from '../shared/types.ts';

// Ensure botArchiveStore runs in memory mode (no ADC)
const emptyAdcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voxcraft-secbot-noadc-'));
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
delete process.env.K_SERVICE;
process.env.APPDATA = emptyAdcDir;
process.env.HOME = emptyAdcDir;
process.env.USERPROFILE = emptyAdcDir;
process.env.FIREBASE_PROJECT_ID = 'test-project';

const baseSpeakInput: BotSpeakInput = {
  text: 'ทดสอบระบบเสียง',
  voice: 'Kore',
  language: 'th',
  emotion: 'natural',
  style: '',
  speed: 1,
  model: 'gemini-3.8-flash-tts',
  ultraHuman: true,
  naturalVoice: false,
  format: 'mp3',
  responseType: 'json',
  forceNew: false,
};

function makeUsage(costThb: number, action: 'generate' | 'direct' = 'generate'): UsageCostSummary {
  return {
    model: action === 'direct' ? 'gemini-4-hydrogen' : 'gemini-3.8-flash-tts',
    action,
    inputTokens: 20,
    outputTokens: 20,
    estimatedCostUsd: Number((costThb / 35).toFixed(6)),
    estimatedCostThb: costThb,
    timestamp: Date.now(),
  };
}

// ============================================================================
// SEC-001: Scoped GET /api/bot/history & owner-only cleanup
// ============================================================================

test('SEC-001: getBotArchiveSnapshot with scopedView=true hides global ledger, storageBackend, lastPurgedCount and summarizes only caller records', async () => {
  const store = await import('./botArchiveStore.ts');
  await store.clearAllBotRecords();
  await store.resetBotUsageLedger();

  // Owner generates a record (counted in global ledger)
  await store.recordBotSpeechArchive({
    text: 'owner secret speech',
    voiceUsed: 'Kore',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'natural',
    style: '',
    format: 'mp3',
    mimeType: 'audio/mpeg',
    durationSec: 2,
    buffer: Buffer.from('owner-audio'),
    source: 'mcp',
    usage: makeUsage(12.5),
    ownerUid: 'uid-owner',
    countInGlobalLedger: true,
  });

  // Alice (personal key) generates a record
  await store.recordBotSpeechArchive({
    text: 'alice speech',
    voiceUsed: 'Puck',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'natural',
    style: '',
    format: 'mp3',
    mimeType: 'audio/mpeg',
    durationSec: 1,
    buffer: Buffer.from('alice-audio'),
    source: 'api',
    usage: makeUsage(1.2),
    ownerUid: 'uid-alice',
    apiKeyId: 'key_alice',
    countInGlobalLedger: false,
  });

  // Scoped view for Alice: only Alice's record, usage computed from Alice's record, no storageBackend/lastPurgedCount
  const aliceSnap = await store.getBotArchiveSnapshot({
    ownerUid: 'uid-alice',
    includeLegacy: false,
    scopedView: true,
    forceCleanup: true, // must be ignored for scoped callers
  });
  assert.equal(aliceSnap.records.length, 1);
  assert.equal(aliceSnap.records[0].ownerUid, 'uid-alice');
  assert.equal(aliceSnap.usage.totalCalls, 1);
  assert.ok(Math.abs(aliceSnap.usage.totalCostThb - 1.2) < 1e-6);
  assert.ok(Math.abs(aliceSnap.usage.dayCostThb - 1.2) < 1e-6);
  assert.equal('storageBackend' in aliceSnap, false);
  assert.equal('lastPurgedCount' in aliceSnap, false);

  // Scoped view for Bob (no records): zero usage, never sees owner's 12.5 THB
  const bobSnap = await store.getBotArchiveSnapshot({
    ownerUid: 'uid-bob',
    includeLegacy: false,
    scopedView: true,
  });
  assert.equal(bobSnap.records.length, 0);
  assert.equal(bobSnap.usage.totalCalls, 0);
  assert.equal(bobSnap.usage.totalCostThb, 0);
  assert.equal('storageBackend' in bobSnap, false);
  assert.equal('lastPurgedCount' in bobSnap, false);

  // Owner web view (scopedView omitted / false): keeps full global ledger + storageBackend + lastPurgedCount
  const ownerSnap = await store.getBotArchiveSnapshot({
    ownerUid: 'uid-owner',
    includeLegacy: true,
    scopedView: false,
  });
  assert.equal(ownerSnap.storageBackend, 'memory');
  assert.equal(typeof ownerSnap.lastPurgedCount, 'number');
  assert.ok(Math.abs(ownerSnap.usage.totalCostThb - 12.5) < 1e-6);

  await store.clearAllBotRecords();
  await store.resetBotUsageLedger();
});

test('SEC-001: summarizeBotRecordsUsage accurately aggregates day/month/total from records only', () => {
  const now = Date.UTC(2026, 11, 15, 5, 0, 0); // 2026-12-15 12:00 Bangkok
  const yesterday = now - 24 * 60 * 60 * 1000;
  const ledger = summarizeBotRecordsUsage(
    [
      {
        id: 'bot_1',
        title: 't1',
        text: 'a',
        textPreview: 'a',
        voiceUsed: 'Kore',
        modelUsed: 'gemini-3.8-flash-tts',
        language: 'th',
        emotion: 'natural',
        style: '',
        format: 'mp3',
        mimeType: 'audio/mpeg',
        durationSec: 1,
        fileSizeBytes: 100,
        storagePath: 'bot-audio/bot_1.mp3',
        source: 'api',
        usage: { ...makeUsage(2.0), timestamp: yesterday },
        createdAtMs: yesterday,
        expiresAtMs: yesterday + 1000,
        hasAudio: true,
      },
      {
        id: 'bot_2',
        title: 't2',
        text: 'b',
        textPreview: 'b',
        voiceUsed: 'Kore',
        modelUsed: 'gemini-3.8-flash-tts',
        language: 'th',
        emotion: 'natural',
        style: '',
        format: 'mp3',
        mimeType: 'audio/mpeg',
        durationSec: 1,
        fileSizeBytes: 100,
        storagePath: 'bot-audio/bot_2.mp3',
        source: 'mcp',
        usage: { ...makeUsage(3.5), timestamp: now },
        createdAtMs: now,
        expiresAtMs: now + 1000,
        hasAudio: true,
      },
    ],
    now,
  );
  assert.equal(ledger.totalCalls, 2);
  assert.equal(ledger.daySpeakCalls, 1);
  assert.ok(Math.abs(ledger.dayCostThb - 3.5) < 1e-6);
  assert.ok(Math.abs(ledger.totalCostThb - 5.5) < 1e-6);
  assert.equal(ledger.lastCallSource, 'mcp');
});

// ============================================================================
// SEC-002: Scoped bot caps + per-key & per-owner daily request cap
// ============================================================================

test('SEC-002: parsePersonalKeyDailyLimit defaults to 500 and reads API_KEY_LIMIT_DAILY_SPEAK', () => {
  assert.equal(DEFAULT_API_KEY_DAILY_SPEAK_LIMIT, 500);
  assert.equal(parsePersonalKeyDailyLimit({}), 500);
  assert.equal(parsePersonalKeyDailyLimit({ API_KEY_LIMIT_DAILY_SPEAK: '25' }), 25);
  assert.equal(parsePersonalKeyDailyLimit({ API_KEY_LIMIT_DAILY_SPEAK: 'invalid' }), 500);
});

test('SEC-002: shouldApplyGlobalBotLimits applies only to owner/free bot usage, not paying personal keys or service keys', () => {
  assert.equal(shouldApplyGlobalBotLimits(undefined), true);
  assert.equal(shouldApplyGlobalBotLimits({ uid: 'u-owner', role: 'owner', actor: 'bot' }), true);
  assert.equal(shouldApplyGlobalBotLimits({ uid: 'u-owner', role: 'owner', actor: 'personal_key' }), true);
  assert.equal(shouldApplyGlobalBotLimits({ uid: 'u-trusted', role: 'trusted', actor: 'personal_key' }), true);
  assert.equal(shouldApplyGlobalBotLimits({ uid: 'u-alice', role: 'user', actor: 'personal_key' }), false);
  assert.equal(shouldApplyGlobalBotLimits({ uid: 'u-owner', role: 'owner', actor: 'service_key' }), false);
});

test('SEC-002: consumePersonalKeyDailyRequest enforces per-key and per-owner cap and resets on next Bangkok day', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const day1 = Date.UTC(2026, 11, 15, 5, 0, 0); // 2026-12-15 12:00 UTC+7
  const day2 = Date.UTC(2026, 11, 16, 5, 0, 0); // 2026-12-16 12:00 UTC+7

  const aliceK1 = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Alice Key 1',
    nowMs: day1,
  });
  const aliceK2 = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Alice Key 2',
    nowMs: day1,
  });
  const bobK1 = await apiKeys.createPersonalKey({
    ownerUid: 'uid-bob',
    ownerEmail: 'bob@example.com',
    name: 'Bob Key 1',
    nowMs: day1,
  });

  // Cap = 2: Alice uses 1 on key1 and 1 on key2 → owner cap (2) reached
  await apiKeys.consumePersonalKeyDailyRequest(aliceK1.key.id, 'uid-alice', 2, day1);
  await apiKeys.consumePersonalKeyDailyRequest(aliceK2.key.id, 'uid-alice', 2, day1);
  await assert.rejects(
    () => apiKeys.consumePersonalKeyDailyRequest(aliceK2.key.id, 'uid-alice', 2, day1),
    (err: unknown) => err instanceof KeyDailyRequestLimitError && err.limit === 2 && err.scope === 'user',
  );

  // Bob is completely unaffected
  const bobRes = await apiKeys.consumePersonalKeyDailyRequest(bobK1.key.id, 'uid-bob', 2, day1);
  assert.equal(bobRes.keyDayCalls, 1);

  // Next day: Alice's cap resets
  const nextDayRes = await apiKeys.consumePersonalKeyDailyRequest(aliceK1.key.id, 'uid-alice', 2, day2);
  assert.equal(nextDayRes.keyDayCalls, 1);
  assert.equal(nextDayRes.ownerDayCalls, 1);
});

test('SEC-002: user A exhausting their key cap does not block user B, owner, or service key; owner still bounded by global caps; cache hits still work', async () => {
  const apiKeys = createMemoryApiKeyStore();
  const aliceKey = await apiKeys.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Alice',
  });
  const bobKey = await apiKeys.createPersonalKey({
    ownerUid: 'uid-bob',
    ownerEmail: 'bob@example.com',
    name: 'Bob',
  });
  const ownerKey = await apiKeys.createPersonalKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'Owner',
  });
  const serviceKey = await apiKeys.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE',
    dailyCostCapThb: 500,
  });

  const archive = new Map<string, { id: string; buffer: Buffer; speech: GeneratedSpeech }>();
  let globalLedger: BotUsageLedger = createEmptyBotUsageLedger();
  const personalDailyCap = 2;

  const service = createBotService({
    limits: { ...parseBotLimits({}), dailySpeakCalls: 1 }, // owner global cap = 1
    synthesize: async (i) => ({
      buffer: Buffer.from(`audio-${i.text}`),
      mimeType: 'audio/mpeg',
      format: i.format,
      durationSec: 1,
      modelUsed: i.model,
      voiceUsed: i.voice,
      usage: makeUsage(0.5),
    }),
    direct: async (req) => ({
      text: req.segments.join('\n'),
      segments: req.segments,
      unchanged: req.segments.length,
      usage: makeUsage(0.1, 'direct'),
    }),
    findReusableSpeech: async (hash) => {
      const hit = archive.get(hash);
      return hit ? { archiveId: hit.id, buffer: hit.buffer, speech: hit.speech } : null;
    },
    archiveSpeech: async ({ hash, speech, countInGlobalLedger = true }) => {
      const id = `rec_${archive.size + 1}`;
      archive.set(hash, { id, buffer: speech.buffer, speech });
      if (countInGlobalLedger) {
        globalLedger = {
          ...globalLedger,
          daySpeakCalls: globalLedger.daySpeakCalls + 1,
          dayCostThb: globalLedger.dayCostThb + speech.usage.estimatedCostThb,
        };
      }
      return id;
    },
    findCachedDirect: async () => null,
    saveDirect: async () => {},
    getLedger: async () => globalLedger,
    consumePersonalKeyDailyRequest: async (keyId, ownerUid) => {
      await apiKeys.consumePersonalKeyDailyRequest(keyId, ownerUid, personalDailyCap);
    },
  });

  const aliceCtx = {
    scopeUid: 'uid-alice',
    apiKeyId: aliceKey.key.id,
    payer: {
      uid: 'uid-alice',
      role: 'user' as const,
      actor: 'personal_key' as const,
      apiKey: { id: aliceKey.key.id, name: 'Alice', kind: 'personal' as const, dailyCreditLimit: null },
    },
  };
  const bobCtx = {
    scopeUid: 'uid-bob',
    apiKeyId: bobKey.key.id,
    payer: {
      uid: 'uid-bob',
      role: 'user' as const,
      actor: 'personal_key' as const,
      apiKey: { id: bobKey.key.id, name: 'Bob', kind: 'personal' as const, dailyCreditLimit: null },
    },
  };
  const ownerCtx = {
    scopeUid: 'uid-owner',
    apiKeyId: ownerKey.key.id,
    payer: {
      uid: 'uid-owner',
      role: 'owner' as const,
      actor: 'personal_key' as const,
      apiKey: { id: ownerKey.key.id, name: 'Owner', kind: 'personal' as const, dailyCreditLimit: null },
    },
  };
  const serviceCtx = {
    scopeUid: 'obo_line_u1',
    apiKeyId: serviceKey.key.id,
    payer: {
      uid: 'uid-owner',
      role: 'owner' as const,
      actor: 'service_key' as const,
      apiKey: { id: serviceKey.key.id, name: 'LINE', kind: 'service' as const, dailyCreditLimit: null },
    },
  };

  // Alice exhausts her cap of 2
  await service.speak({ ...baseSpeakInput, text: 'alice 1' }, 'api', aliceCtx);
  await service.speak({ ...baseSpeakInput, text: 'alice 2' }, 'api', aliceCtx);
  await assert.rejects(
    () => service.speak({ ...baseSpeakInput, text: 'alice 3' }, 'api', aliceCtx),
    KeyDailyRequestLimitError,
  );

  // Alice's cache hit still works even when at cap
  const cached = await service.speak({ ...baseSpeakInput, text: 'alice 1' }, 'api', aliceCtx);
  assert.equal(cached.reused, true);

  // Global ledger must still be 0 (Alice did not pollute owner's global cap)
  assert.equal(globalLedger.daySpeakCalls, 0);

  // Bob, Service Key, and Owner all succeed
  await service.speak({ ...baseSpeakInput, text: 'bob 1' }, 'api', bobCtx);
  await service.speak({ ...baseSpeakInput, text: 'line 1' }, 'api', serviceCtx);
  await service.speak({ ...baseSpeakInput, text: 'owner 1' }, 'api', ownerCtx);
  assert.equal(globalLedger.daySpeakCalls, 1);

  // Owner's 2nd call hits the global cap (1)
  await assert.rejects(
    () => service.speak({ ...baseSpeakInput, text: 'owner 2' }, 'api', ownerCtx),
    (err: unknown) => err instanceof BotLimitError && err.code === 'BOT_DAILY_SPEAK_LIMIT',
  );

  // Even while owner's global cap is exhausted, Bob and Service Key are NOT blocked
  await service.speak({ ...baseSpeakInput, text: 'bob 2' }, 'api', bobCtx);
  await service.speak({ ...baseSpeakInput, text: 'line 2' }, 'api', serviceCtx);
});

// ============================================================================
// SEC-010: Combined credit pre-check, director refund on speech failure, 1 req = 1 hit
// ============================================================================

function createWiredBotServiceForSec010(opts: {
  creditStore: ReturnType<typeof createMemoryCreditStore>;
  apiKeys: ReturnType<typeof createMemoryApiKeyStore>;
  personalDailyCap?: number;
  failSynth?: boolean;
}) {
  const calls = { direct: 0, synth: 0, quotaHits: 0 };
  const archive = new Map<string, { id: string; buffer: Buffer; speech: GeneratedSpeech }>();
  const directCache = new Map<string, unknown>();

  const deps: BotServiceDeps = {
    limits: parseBotLimits({}),
    precheckNaturalSpeakCredits: async ({ input, directSegments, payer }) => {
      if (isFreeRole(payer)) return;
      const directCredits = quoteDirect(DEFAULT_PRICING, naturalizeBillableChars(directSegments));
      const speakCredits = quoteSpeak(DEFAULT_PRICING, input.model, botSpeakBillableChars(input));
      const required = directCredits + speakCredits;
      const balance = await opts.creditStore.getBalance(payer.uid);
      if (balance < required) {
        throw new InsufficientCreditsError(required, balance);
      }
    },
    consumePersonalKeyDailyRequest: async (keyId, ownerUid) => {
      calls.quotaHits += 1;
      await opts.apiKeys.consumePersonalKeyDailyRequest(keyId, ownerUid, opts.personalDailyCap ?? 500);
    },
    direct: async (req, payer, hooks) => {
      const actor: BillingActor = payer ?? { uid: 'uid-owner', role: 'owner', actor: 'bot' };
      const units = naturalizeBillableChars(req.segments);
      const credits = isFreeRole(actor) ? 0 : quoteDirect(DEFAULT_PRICING, units);
      const billed = await withCharge(
        { store: opts.creditStore, apiKeys: opts.apiKeys },
        actor,
        { credits, feature: 'direct', model: 'gemini-4-hydrogen', units },
        async () => {
          calls.direct += 1;
          const out = req.segments.map((s) => `<breath> ${s}`);
          return { text: out.join('\n'), segments: out, unchanged: 0, usage: makeUsage(0.05, 'direct') };
        },
      );
      if (billed.rollback) hooks?.onCharged?.(billed.rollback);
      return billed.result;
    },
    synthesize: async (i, payer) => {
      const actor: BillingActor = payer ?? { uid: 'uid-owner', role: 'owner', actor: 'bot' };
      const units = botSpeakBillableChars(i);
      const credits = isFreeRole(actor) ? 0 : quoteSpeak(DEFAULT_PRICING, i.model, units);
      const billed = await withCharge(
        { store: opts.creditStore, apiKeys: opts.apiKeys },
        actor,
        { credits, feature: 'speak', model: i.model, units },
        async () => {
          calls.synth += 1;
          if (opts.failSynth) throw new Error('Gemini TTS 500 failure');
          return {
            buffer: Buffer.from('mp3-bytes'),
            mimeType: 'audio/mpeg',
            format: i.format,
            durationSec: 1,
            modelUsed: i.model,
            voiceUsed: i.voice,
            usage: makeUsage(0.1),
          };
        },
      );
      return billed.result;
    },
    findReusableSpeech: async (hash) => {
      const hit = archive.get(hash);
      return hit ? { archiveId: hit.id, buffer: hit.buffer, speech: hit.speech } : null;
    },
    archiveSpeech: async ({ hash, speech }) => {
      const id = `rec_${archive.size + 1}`;
      archive.set(hash, { id, buffer: speech.buffer, speech });
      return id;
    },
    findCachedDirect: async (hash) => (directCache.get(hash) as never) ?? null,
    saveDirect: async ({ hash, result }) => {
      directCache.set(hash, result);
    },
    getLedger: async () => createEmptyBotUsageLedger(),
  };

  return { service: createBotService(deps), calls };
}

test('SEC-010: balance enough for director (10) but not director+speech (50) fails 402 with 0 credits charged and 0 Gemini calls', async () => {
  const creditStore = createMemoryCreditStore();
  const apiKeys = createMemoryApiKeyStore();
  await creditStore.adjust('u_low', 25, 'seed', 'admin');
  const k = await apiKeys.createPersonalKey({
    ownerUid: 'u_low',
    ownerEmail: 'low@example.com',
    name: 'Low',
  });

  const { service, calls } = createWiredBotServiceForSec010({ creditStore, apiKeys });
  const text100 = 'ก'.repeat(100); // direct=10, speak=40 → need 50
  await assert.rejects(
    () =>
      service.speak({ ...baseSpeakInput, text: text100, naturalVoice: true }, 'mcp', {
        scopeUid: 'u_low',
        apiKeyId: k.key.id,
        payer: {
          uid: 'u_low',
          role: 'user',
          actor: 'personal_key',
          apiKey: { id: k.key.id, name: 'Low', kind: 'personal', dailyCreditLimit: null },
        },
      }),
    (err: unknown) => err instanceof InsufficientCreditsError && err.required === 50 && err.balance === 25,
  );
  assert.equal(await creditStore.getBalance('u_low'), 25);
  assert.equal(calls.direct, 0);
  assert.equal(calls.synth, 0);
  assert.equal(calls.quotaHits, 0);
});

test('SEC-010: speech failure after director succeeded refunds director charge and releases daily credit reservation', async () => {
  const creditStore = createMemoryCreditStore();
  const apiKeys = createMemoryApiKeyStore();
  await creditStore.adjust('u_err', 200, 'seed', 'admin');
  const k = await apiKeys.createPersonalKey({
    ownerUid: 'u_err',
    ownerEmail: 'err@example.com',
    name: 'Err',
    dailyCreditLimit: 100,
  });

  const { service, calls } = createWiredBotServiceForSec010({ creditStore, apiKeys, failSynth: true });
  const text100 = 'ก'.repeat(100);
  await assert.rejects(
    () =>
      service.speak({ ...baseSpeakInput, text: text100, naturalVoice: true }, 'api', {
        scopeUid: 'u_err',
        apiKeyId: k.key.id,
        payer: {
          uid: 'u_err',
          role: 'user',
          actor: 'personal_key',
          apiKey: { id: k.key.id, name: 'Err', kind: 'personal', dailyCreditLimit: 100 },
        },
      }),
    /Gemini TTS 500 failure/,
  );
  assert.equal(calls.direct, 1);
  assert.equal(calls.synth, 1);
  // Both speech charge and director charge refunded -> balance unchanged
  assert.equal(await creditStore.getBalance('u_err'), 200);
  // Daily credit limit reservation for both director and speech released
  const keys = await apiKeys.listPersonalKeys('u_err');
  assert.equal(keys[0].dayCreditsUsed, 0);
});

test('SEC-010: free role (owner) with 0 balance is unaffected by pre-check, and naturalVoice speak counts as 1 per-key daily hit', async () => {
  const creditStore = createMemoryCreditStore();
  const apiKeys = createMemoryApiKeyStore();
  await creditStore.adjust('u_paid', 200, 'seed', 'admin');
  const paidKey = await apiKeys.createPersonalKey({
    ownerUid: 'u_paid',
    ownerEmail: 'paid@example.com',
    name: 'Paid',
  });
  const ownerKey = await apiKeys.createPersonalKey({
    ownerUid: 'u_owner',
    ownerEmail: 'owner@example.com',
    name: 'Owner',
  });

  const { service, calls } = createWiredBotServiceForSec010({ creditStore, apiKeys });

  // Owner with 0 balance succeeds with naturalVoice=true
  const ownerRes = await service.speak({ ...baseSpeakInput, text: 'สวัสดีเจ้าของ', naturalVoice: true }, 'mcp', {
    scopeUid: 'u_owner',
    apiKeyId: ownerKey.key.id,
    payer: {
      uid: 'u_owner',
      role: 'owner',
      actor: 'personal_key',
      apiKey: { id: ownerKey.key.id, name: 'Owner', kind: 'personal', dailyCreditLimit: null },
    },
  });
  assert.equal(ownerRes.naturalVoice.applied, true);
  assert.equal(await creditStore.getBalance('u_owner'), 0);

  // Paying personal key: naturalVoice=true runs both director + synthesize, but counts as ONLY 1 daily cap hit
  calls.quotaHits = 0;
  const paidRes = await service.speak({ ...baseSpeakInput, text: 'สวัสดีลูกค้า', naturalVoice: true }, 'mcp', {
    scopeUid: 'u_paid',
    apiKeyId: paidKey.key.id,
    payer: {
      uid: 'u_paid',
      role: 'user',
      actor: 'personal_key',
      apiKey: { id: paidKey.key.id, name: 'Paid', kind: 'personal', dailyCreditLimit: null },
    },
  });
  assert.equal(paidRes.naturalVoice.applied, true);
  assert.equal(calls.quotaHits, 1);
});
