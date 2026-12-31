import test from 'node:test';
import assert from 'node:assert/strict';
import { BotLimitError, createBotService, type BotServiceDeps, type GeneratedSpeech } from './botService.ts';
import { createEmptyBotUsageLedger, type BotUsageLedger } from './botArchiveUtils.ts';
import { buildDirectFingerprint, parseBotLimits } from './botGuard.ts';
import { botSpeakBillableChars, type BotSpeakInput } from './botMcp.ts';
import { naturalizeBillableChars } from './naturalVoice.ts';
import { createMemoryCreditStore } from './creditStore.ts';
import { isFreeRole, withCharge, type BillingActor } from './billing.ts';
import { DEFAULT_PRICING, quoteDirect, quoteSpeak } from '../shared/pricing.ts';
import type { UsageCostSummary } from '../shared/types.ts';

const input: BotSpeakInput = {
  text: 'ทดสอบ',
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

const usage: UsageCostSummary = {
  model: 'gemini-3.8-flash-tts',
  action: 'generate',
  inputTokens: 10,
  outputTokens: 10,
  estimatedCostUsd: 0.001,
  estimatedCostThb: 0.03,
  timestamp: 1,
};

/** In-memory fake of the archive + Gemini, counting how often Gemini is called. */
function fakeDeps(overrides: Partial<BotServiceDeps> = {}) {
  const archive = new Map<string, { id: string; buffer: Buffer; speech: GeneratedSpeech }>();
  const directCache = new Map<string, unknown>();
  let ledger: BotUsageLedger = createEmptyBotUsageLedger();
  const calls = { synth: 0, direct: 0 };
  const deps: BotServiceDeps = {
    limits: parseBotLimits({}),
    synthesize: async (i) => {
      calls.synth += 1;
      const buffer = Buffer.from(`audio-${calls.synth}`);
      return {
        buffer,
        mimeType: 'audio/mpeg',
        format: i.format,
        durationSec: 1,
        modelUsed: i.model,
        voiceUsed: i.voice,
        usage,
      };
    },
    direct: async (req) => {
      calls.direct += 1;
      const out = req.segments.map((s) => `<breath> ${s}`);
      return { text: out.join('\n'), segments: out, unchanged: 0, usage: { ...usage, action: 'direct' } };
    },
    findReusableSpeech: async (hash) => {
      const hit = archive.get(hash);
      return hit ? { archiveId: hit.id, buffer: hit.buffer, speech: hit.speech } : null;
    },
    archiveSpeech: async ({ hash, speech }) => {
      const id = `rec${archive.size + 1}`;
      archive.set(hash, { id, buffer: speech.buffer, speech });
      ledger = { ...ledger, daySpeakCalls: ledger.daySpeakCalls + 1, dayCostThb: ledger.dayCostThb + 0.03 };
      return id;
    },
    findCachedDirect: async (hash) => (directCache.get(hash) as never) ?? null,
    saveDirect: async ({ hash, result }) => {
      directCache.set(hash, result);
      ledger = { ...ledger, dayDirectCalls: ledger.dayDirectCalls + 1 };
    },
    getLedger: async () => ledger,
    ...overrides,
  };
  return { deps, calls, setLedger: (l: Partial<BotUsageLedger>) => (ledger = { ...ledger, ...l }) };
}

test('identical second request reuses the stored file and does not call Gemini', async () => {
  const { deps, calls } = fakeDeps();
  const service = createBotService(deps);
  const first = await service.speak(input, 'api');
  const second = await service.speak({ ...input, responseType: 'audio' }, 'mcp');
  assert.equal(calls.synth, 1);
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.equal(second.archiveId, first.archiveId);
  assert.deepEqual(second.buffer, first.buffer);
  assert.equal(second.usage.estimatedCostThb, 0);
  assert.equal(second.usage.cached, true);
});

test('forceNew generates a new take even when an identical file exists', async () => {
  const { deps, calls } = fakeDeps();
  const service = createBotService(deps);
  await service.speak(input, 'api');
  const again = await service.speak({ ...input, forceNew: true }, 'api');
  assert.equal(calls.synth, 2);
  assert.equal(again.reused, false);
});

test('a different input generates a new file', async () => {
  const { deps, calls } = fakeDeps();
  const service = createBotService(deps);
  await service.speak(input, 'api');
  await service.speak({ ...input, speed: 1.2 }, 'api');
  assert.equal(calls.synth, 2);
});

test('identical requests arriving together call Gemini once and archive once', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { deps, calls } = fakeDeps();
  const slowSynth = deps.synthesize;
  let archived = 0;
  const archiveSpeech = deps.archiveSpeech;
  const service = createBotService({
    ...deps,
    synthesize: async (i) => {
      await gate;
      return slowSynth(i);
    },
    archiveSpeech: async (a) => {
      archived += 1;
      return archiveSpeech(a);
    },
  });
  const p1 = service.speak(input, 'mcp');
  const p2 = service.speak(input, 'mcp');
  release();
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(calls.synth, 1);
  assert.equal(archived, 1);
  assert.equal(a.reused, false);
  assert.equal(b.reused, true);
  assert.equal(b.usage.estimatedCostThb, 0);
});

test('speech is refused without calling Gemini when a cap is reached', async () => {
  const { deps, calls, setLedger } = fakeDeps();
  const service = createBotService({ ...deps, limits: { ...deps.limits, dailySpeakCalls: 1 } });
  setLedger({ daySpeakCalls: 1 });
  await assert.rejects(service.speak(input, 'api'), (err: unknown) => {
    assert.ok(err instanceof BotLimitError);
    assert.equal(err.code, 'BOT_DAILY_SPEAK_LIMIT');
    return true;
  });
  assert.equal(calls.synth, 0);
});

test('reusing an existing file still works when a cap is reached (it costs nothing)', async () => {
  const { deps, calls, setLedger } = fakeDeps();
  const service = createBotService({ ...deps, limits: { ...deps.limits, dailySpeakCalls: 1 } });
  await service.speak(input, 'api');
  setLedger({ daySpeakCalls: 1 });
  const again = await service.speak(input, 'api');
  assert.equal(again.reused, true);
  assert.equal(calls.synth, 1);
});

test('direct scripting reuses identical results and respects its own cap', async () => {
  const { deps, calls, setLedger } = fakeDeps();
  const service = createBotService({ ...deps, limits: { ...deps.limits, dailyDirectCalls: 1 } });
  const req = { segments: ['บท'], language: 'th', forceNew: false };
  const first = await service.direct(req, 'mcp');
  const second = await service.direct(req, 'mcp');
  assert.equal(calls.direct, 1);
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.equal(second.usage.estimatedCostThb, 0);
  setLedger({ dayDirectCalls: 1 });
  await assert.rejects(service.direct({ ...req, segments: ['บทใหม่'] }, 'mcp'), BotLimitError);
  assert.equal(calls.direct, 1);
});

test('billing via botService matches web app: paying user charged for direct (7/100) and speak pauses, bot/owner free, cache hit free, and bot stats recorded once (BL-066)', async () => {
  const store = createMemoryCreditStore();
  await store.adjust('u_pay', 500, 'seed', 'admin');
  const payingUser: BillingActor = { uid: 'u_pay', role: 'user', actor: 'user' };
  const botOwner: BillingActor = { uid: 'owner_1', role: 'owner', actor: 'bot' };

  const { deps } = fakeDeps();
  const rawSynth = deps.synthesize;
  const rawDirect = deps.direct;
  const service = createBotService({
    ...deps,
    synthesize: async (i, payer = botOwner) => {
      const units = botSpeakBillableChars(i);
      const credits = isFreeRole(payer) ? 0 : quoteSpeak(DEFAULT_PRICING, i.model, units);
      const billed = await withCharge({ store }, payer, { credits, feature: 'speak', model: i.model, units }, () => rawSynth(i));
      return billed.result;
    },
    direct: async (req, payer = botOwner) => {
      const units = naturalizeBillableChars(req.segments);
      const credits = isFreeRole(payer) ? 0 : quoteDirect(DEFAULT_PRICING, units);
      const billed = await withCharge({ store }, payer, { credits, feature: 'direct', model: 'gemini-4-hydrogen', units }, () => rawDirect(req));
      return billed.result;
    },
  });

  // 1. Paying user directs 200 chars → 14 credits (7/100)
  const dReq = { segments: ['a'.repeat(200)], language: 'th', forceNew: false };
  await service.direct(dReq, 'mcp', payingUser);
  assert.equal(await store.getBalance('u_pay'), 486);
  // Cached repeat is free
  await service.direct(dReq, 'mcp', payingUser);
  assert.equal(await store.getBalance('u_pay'), 486);

  // 2. Paying user speaks 100 chars + 2s pause (20 chars) = 120 chars → 96 credits on flash-tts
  const sReq = { ...input, text: `${'a'.repeat(100)}[พัก 2 วิ]` };
  await service.speak(sReq, 'mcp', payingUser);
  assert.equal(await store.getBalance('u_pay'), 390);

  // 3. Owner/bot key pays 0 credits, recorded once per fresh Gemini call as bot usage (BL-066)
  const botDirReq = { segments: ['b'.repeat(200)], language: 'th', forceNew: false };
  await service.direct(botDirReq, 'mcp', botOwner);
  await service.direct(botDirReq, 'mcp', botOwner); // cache hit → must not record again
  await service.speak(input, 'api', botOwner);
  await service.speak(input, 'mcp', botOwner); // cache hit → must not record again
  assert.equal(await store.getBalance('owner_1'), 0);

  const stats = await store.getStats('2000-01-01', '2099-12-31');
  assert.equal(stats.length, 1);
  // 2 paying calls (user direct + user speak) + 2 fresh bot calls (bot direct + bot speak) = 4 total calls
  assert.equal(stats[0].calls, 4);
  assert.equal(stats[0].botCalls, 2);
  assert.ok(Math.abs((stats[0].botCostThb ?? 0) - 0.06) < 1e-9);
  assert.ok(Math.abs(stats[0].paidCostThb - 0.06) < 1e-9);
  assert.ok(Math.abs(stats[0].costThb - 0.12) < 1e-9);
  assert.equal(stats[0].chargedCredits, 110); // 14 direct + 96 speak
});

test('naturalVoice default (true) directs script, bills director + final speech (with pauses), and caches both', async () => {
  const store = createMemoryCreditStore();
  await store.adjust('u_pay', 500, 'seed', 'admin');
  const payingKey: BillingActor = { uid: 'u_pay', role: 'user', actor: 'personal_key' };

  const synthTexts: string[] = [];
  const { deps, calls } = fakeDeps();
  const rawSynth = deps.synthesize;
  const service = createBotService({
    ...deps,
    direct: async (req, payer) => {
      calls.direct += 1;
      const units = naturalizeBillableChars(req.segments);
      const credits = payer && !isFreeRole(payer) ? quoteDirect(DEFAULT_PRICING, units) : 0;
      const billed = await withCharge(
        { store },
        payer ?? payingKey,
        { credits, feature: 'direct', model: 'gemini-4-hydrogen', units },
        async () => {
          const out = req.segments.map((s) => `<breath> ${s} [พัก 1 วิ]`);
          return { text: out.join('\n'), segments: out, unchanged: 0, usage: { ...usage, action: 'direct' as const } };
        },
      );
      return billed.result;
    },
    synthesize: async (i, payer) => {
      synthTexts.push(i.text);
      const units = botSpeakBillableChars(i);
      const credits = payer && !isFreeRole(payer) ? quoteSpeak(DEFAULT_PRICING, i.model, units) : 0;
      const billed = await withCharge(
        { store },
        payer ?? payingKey,
        { credits, feature: 'speak', model: i.model, units },
        () => rawSynth(i),
      );
      return billed.result;
    },
  });

  // 100-char plain text -> director bills 100 chars (min 10 credits since 7 < minCharge 10),
  // directed text = "<breath> " (9) + 100 + " [พัก 1 วิ]" (1 + 10 pause chars) = 120 chars -> speak bills 48 credits.
  const plain100 = 'ก'.repeat(100);
  const first = await service.speak({ ...input, text: plain100, naturalVoice: true }, 'mcp', {
    scopeUid: 'u_pay',
    payer: payingKey,
  });
  assert.equal(calls.direct, 1);
  assert.equal(calls.synth, 1);
  assert.deepEqual(first.naturalVoice, { applied: true, tags: ['breath', 'sigh', 'laugh', 'gasp'], tagsSource: 'all' });
  assert.equal(synthTexts[0], `<breath> ${plain100} [พัก 1 วิ]`);
  const expectedDirectCredits = quoteDirect(DEFAULT_PRICING, 100);
  const expectedSpeakCredits = quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', botSpeakBillableChars({ text: synthTexts[0], style: '' }));
  assert.equal(await store.getBalance('u_pay'), 500 - expectedDirectCredits - expectedSpeakCredits);

  // Repeating the same request hits both direct cache and speech cache -> 0 extra calls, 0 extra charge
  const second = await service.speak({ ...input, text: plain100, naturalVoice: true }, 'mcp', {
    scopeUid: 'u_pay',
    payer: payingKey,
  });
  assert.equal(calls.direct, 1);
  assert.equal(calls.synth, 1);
  assert.equal(second.reused, true);
  assert.deepEqual(second.naturalVoice, { applied: true, tags: ['breath', 'sigh', 'laugh', 'gasp'], tagsSource: 'all' });
  assert.equal(await store.getBalance('u_pay'), 500 - expectedDirectCredits - expectedSpeakCredits);
});

test('naturalVoice skips director when already tagged or disabled', async () => {
  const { deps, calls } = fakeDeps();
  const service = createBotService(deps);

  const vocalTagged = await service.speak({ ...input, text: '<breath> สวัสดีครับ', naturalVoice: true }, 'mcp');
  assert.equal(calls.direct, 0);
  assert.deepEqual(vocalTagged.naturalVoice, {
    applied: false,
    skippedReason: 'already_tagged',
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });

  const pauseTagged = await service.speak({ ...input, text: 'สวัสดีครับ [พัก 0.5 วิ]', naturalVoice: true }, 'mcp');
  assert.equal(calls.direct, 0);
  assert.deepEqual(pauseTagged.naturalVoice, {
    applied: false,
    skippedReason: 'already_tagged',
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });

  const disabled = await service.speak({ ...input, text: 'ข้อความธรรมดา', naturalVoice: false }, 'mcp');
  assert.equal(calls.direct, 0);
  assert.deepEqual(disabled.naturalVoice, {
    applied: false,
    skippedReason: 'disabled',
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });
});

test('naturalVoice falls back to original text and refunds director charge when director fails', async () => {
  const store = createMemoryCreditStore();
  await store.adjust('u_fail', 500, 'seed', 'admin');
  const payingKey: BillingActor = { uid: 'u_fail', role: 'user', actor: 'personal_key' };

  const synthTexts: string[] = [];
  const { deps, calls } = fakeDeps();
  const rawSynth = deps.synthesize;
  const service = createBotService({
    ...deps,
    direct: async (req, payer) => {
      calls.direct += 1;
      const units = naturalizeBillableChars(req.segments);
      const credits = quoteDirect(DEFAULT_PRICING, units);
      const billed = await withCharge(
        { store },
        payer ?? payingKey,
        { credits, feature: 'direct', model: 'gemini-4-hydrogen', units },
        async () => {
          throw new Error('Gemini 500 boom');
        },
      );
      return billed.result;
    },
    synthesize: async (i, payer) => {
      synthTexts.push(i.text);
      const units = botSpeakBillableChars(i);
      const credits = quoteSpeak(DEFAULT_PRICING, i.model, units);
      const billed = await withCharge(
        { store },
        payer ?? payingKey,
        { credits, feature: 'speak', model: i.model, units },
        () => rawSynth(i),
      );
      return billed.result;
    },
  });

  const plainText = 'ก'.repeat(100);
  const res = await service.speak({ ...input, text: plainText, naturalVoice: true }, 'mcp', {
    scopeUid: 'u_fail',
    payer: payingKey,
  });
  assert.equal(calls.direct, 1);
  assert.equal(calls.synth, 1);
  assert.equal(synthTexts[0], plainText);
  assert.deepEqual(res.naturalVoice, {
    applied: false,
    skippedReason: 'failed',
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });
  // Only speak was charged; director charge was refunded
  const expectedSpeakCredits = quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', 100);
  assert.equal(await store.getBalance('u_fail'), 500 - expectedSpeakCredits);
});

test('naturalVoice directs each segment separately when input came as segments, and reports unchanged when untouched', async () => {
  const seenDirectSegments: string[][] = [];
  const synthTexts: string[] = [];
  const { deps } = fakeDeps();
  const rawSynth = deps.synthesize;
  const service = createBotService({
    ...deps,
    direct: async (req) => {
      seenDirectSegments.push(req.segments);
      if (req.segments[0] === 'ไม่เปลี่ยน') {
        return { text: req.segments.join('\n'), segments: req.segments, unchanged: req.segments.length, usage };
      }
      const out = req.segments.map((s) => `<breath> ${s}`);
      return { text: out.join('\n'), segments: out, unchanged: 0, usage };
    },
    synthesize: async (i) => {
      synthTexts.push(i.text);
      return rawSynth(i);
    },
  });

  const segRes = await service.speak(
    { ...input, text: 'ท่อนหนึ่ง\nท่อนสอง', segments: ['ท่อนหนึ่ง', 'ท่อนสอง'], naturalVoice: true },
    'mcp',
  );
  assert.deepEqual(seenDirectSegments[0], ['ท่อนหนึ่ง', 'ท่อนสอง']);
  assert.equal(synthTexts[0], '<breath> ท่อนหนึ่ง\n<breath> ท่อนสอง');
  assert.deepEqual(segRes.naturalVoice, { applied: true, tags: ['breath', 'sigh', 'laugh', 'gasp'], tagsSource: 'all' });

  const unchangedRes = await service.speak({ ...input, text: 'ไม่เปลี่ยน', naturalVoice: true }, 'mcp');
  assert.deepEqual(unchangedRes.naturalVoice, {
    applied: false,
    skippedReason: 'unchanged',
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });
});

test('naturalVoiceTags strips disallowed tags on pre-tagged scripts, keeps pauses, and separates director cache fingerprints', async () => {
  const synthTexts: string[] = [];
  const { deps, calls } = fakeDeps();
  const rawSynth = deps.synthesize;
  const service = createBotService({
    ...deps,
    direct: async (req) => {
      calls.direct += 1;
      const prefix = req.naturalVoiceTags && req.naturalVoiceTags.length === 0 ? '' : '<breath> ';
      const out = req.segments.map((s) => `${prefix}${s} [พัก 0.5 วิ]`);
      return { text: out.join('\n'), segments: out, unchanged: 0, usage };
    },
    synthesize: async (i) => {
      synthTexts.push(i.text);
      return rawSynth(i);
    },
  });

  // 1. Pre-tagged script with disallowed <laugh> -> stripped before synthesis, <breath> and [พัก 0.5 วิ] kept
  const preTagged = await service.speak(
    {
      ...input,
      text: '<breath> สวัสดี <laugh> ครับ [พัก 0.5 วิ]',
      naturalVoice: true,
      naturalVoiceTags: ['breath', 'sigh'],
    },
    'mcp',
  );
  assert.equal(calls.direct, 0);
  assert.equal(synthTexts[0], '<breath> สวัสดี ครับ [พัก 0.5 วิ]');
  assert.deepEqual(preTagged.naturalVoice, {
    applied: false,
    skippedReason: 'already_tagged',
    tags: ['breath', 'sigh'],
    tagsSource: 'argument',
  });

  // 2. Empty naturalVoiceTags on pre-tagged script -> all vocal tags stripped, pauses kept
  await service.speak(
    {
      ...input,
      text: '<breath> ทดสอบ <sigh> [พัก 0.5 วิ]',
      naturalVoice: true,
      naturalVoiceTags: [],
    },
    'mcp',
  );
  assert.equal(synthTexts[1], 'ทดสอบ [พัก 0.5 วิ]');

  // 2b. Backchannel markers |mhm| / |yeah| are never stripped (default or subset)
  await service.speak(
    {
      ...input,
      text: '|mhm| สวัสดี <laugh> |yeah|',
      naturalVoice: true,
      naturalVoiceTags: ['breath'],
    },
    'mcp',
  );
  assert.equal(synthTexts[2], '|mhm| สวัสดี |yeah|');

  // 3. Different tag sets produce different director cache fingerprints and do not share cached results
  const fpAll = buildDirectFingerprint({ segments: ['บทเดียวกัน'], language: 'th', naturalVoiceTags: ['breath', 'sigh', 'laugh', 'gasp'] });
  const fpSubset = buildDirectFingerprint({ segments: ['บทเดียวกัน'], language: 'th', naturalVoiceTags: ['breath', 'sigh'] });
  const fpEmpty = buildDirectFingerprint({ segments: ['บทเดียวกัน'], language: 'th', naturalVoiceTags: [] });
  assert.notEqual(fpAll, fpSubset);
  assert.notEqual(fpSubset, fpEmpty);
  assert.notEqual(fpAll, fpEmpty);

  await service.speak({ ...input, text: 'บทเดียวกัน', naturalVoice: true, naturalVoiceTags: ['breath', 'sigh'] }, 'mcp');
  await service.speak({ ...input, text: 'บทเดียวกัน', naturalVoice: true, naturalVoiceTags: [] }, 'mcp');
  assert.equal(calls.direct, 2);
});

test('per-key defaultNaturalVoiceTags applies when argument omitted, is overridden by explicit argument, and falls back to all four for legacy keys', async () => {
  const seenDirectorTags: Array<readonly string[] | undefined> = [];
  const synthTexts: string[] = [];
  const { deps, calls } = fakeDeps();
  const rawSynth = deps.synthesize;
  const service = createBotService({
    ...deps,
    direct: async (req) => {
      calls.direct += 1;
      seenDirectorTags.push(req.naturalVoiceTags);
      // Simulate a misbehaving director that tries to insert <laugh> alongside <breath>
      const out = req.segments.map((s) => `<breath> ${s} <laugh>`);
      return { text: out.join('\n'), segments: out, unchanged: 0, usage };
    },
    synthesize: async (i) => {
      synthTexts.push(i.text);
      return rawSynth(i);
    },
  });

  // 1. Key default ["breath", "sigh"] + omitted argument -> director receives ["breath", "sigh"], <laugh> stripped, tagsSource: 'key_default'
  const keyDefRes = await service.speak(
    { ...input, text: 'สวัสดีจากบอท', naturalVoice: true },
    'mcp',
    { scopeUid: 'u1', defaultNaturalVoiceTags: ['breath', 'sigh'] },
  );
  assert.deepEqual(seenDirectorTags[0], ['breath', 'sigh']);
  assert.equal(synthTexts[0], '<breath> สวัสดีจากบอท');
  assert.deepEqual(keyDefRes.naturalVoice, {
    applied: true,
    tags: ['breath', 'sigh'],
    tagsSource: 'key_default',
  });

  // 2. Explicit argument overrides key default (e.g. asks for laugh even when key default is breath+sigh)
  const overrideRes = await service.speak(
    { ...input, text: 'สวัสดีจากบอท', naturalVoice: true, naturalVoiceTags: ['breath', 'laugh'] },
    'mcp',
    { scopeUid: 'u1', defaultNaturalVoiceTags: ['breath', 'sigh'] },
  );
  assert.deepEqual(seenDirectorTags[1], ['breath', 'laugh']);
  assert.equal(synthTexts[1], '<breath> สวัสดีจากบอท <laugh>');
  assert.deepEqual(overrideRes.naturalVoice, {
    applied: true,
    tags: ['breath', 'laugh'],
    tagsSource: 'argument',
  });

  // 3. Legacy key (defaultNaturalVoiceTags undefined) + omitted argument -> all four, tagsSource: 'all'
  const legacyRes = await service.speak(
    { ...input, text: 'สวัสดีจากคีย์เก่า', naturalVoice: true },
    'mcp',
    { scopeUid: 'u1' },
  );
  assert.deepEqual(seenDirectorTags[2], ['breath', 'sigh', 'laugh', 'gasp']);
  assert.equal(synthTexts[2], '<breath> สวัสดีจากคีย์เก่า <laugh>');
  assert.deepEqual(legacyRes.naturalVoice, {
    applied: true,
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    tagsSource: 'all',
  });

  // 4. auto_direct_script (service.direct) also applies key default when omitted, and caches separately by tag set
  await service.direct(
    { segments: ['สคริปต์ตัวอย่าง'], language: 'th', forceNew: false },
    'mcp',
    { scopeUid: 'u1', defaultNaturalVoiceTags: ['breath', 'sigh'] },
  );
  assert.deepEqual(seenDirectorTags[3], ['breath', 'sigh']);

  await service.direct(
    { segments: ['สคริปต์ตัวอย่าง'], language: 'th', forceNew: false },
    'mcp',
    { scopeUid: 'u1', defaultNaturalVoiceTags: ['breath'] },
  );
  assert.deepEqual(seenDirectorTags[4], ['breath']);
  assert.equal(calls.direct, 5);
});
