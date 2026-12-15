import test from 'node:test';
import assert from 'node:assert/strict';
import { BotLimitError, createBotService, type BotServiceDeps, type GeneratedSpeech } from './botService.ts';
import { createEmptyBotUsageLedger, type BotUsageLedger } from './botArchiveUtils.ts';
import { parseBotLimits } from './botGuard.ts';
import type { BotSpeakInput } from './botMcp.ts';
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
    direct: async () => {
      calls.direct += 1;
      return { directorNotes: 'n', segments: [], usage: { ...usage, action: 'direct' } };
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
  const req = { text: 'บท', language: 'th', mode: 'segments' as const, ultraHuman: true, forceNew: false };
  const first = await service.direct(req, 'mcp');
  const second = await service.direct(req, 'mcp');
  assert.equal(calls.direct, 1);
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.equal(second.usage.estimatedCostThb, 0);
  setLedger({ dayDirectCalls: 1 });
  await assert.rejects(service.direct({ ...req, text: 'บทใหม่' }, 'mcp'), BotLimitError);
  assert.equal(calls.direct, 1);
});

test('botService records usage once per fresh Gemini call and never on cache reuse (BL-066)', async () => {
  const recorded: Array<{ feature: string; model: string; costThb: number; source: string }> = [];
  const { deps } = fakeDeps({
    recordUsage: async (u) => {
      recorded.push(u);
    },
  });
  const service = createBotService(deps);

  await service.speak(input, 'api');
  await service.speak(input, 'mcp'); // reused from archive → must not record again
  assert.equal(recorded.length, 1);
  assert.deepEqual(recorded[0], {
    feature: 'speak',
    model: 'gemini-3.8-flash-tts',
    costThb: 0.03,
    source: 'api',
  });

  const req = { text: 'บททดสอบ', language: 'th', mode: 'segments' as const, ultraHuman: true, forceNew: false };
  await service.direct(req, 'mcp');
  await service.direct(req, 'mcp'); // reused from cache → must not record again
  assert.equal(recorded.length, 2);
  assert.deepEqual(recorded[1], {
    feature: 'direct',
    model: 'gemini-3.8-flash-tts',
    costThb: 0.03,
    source: 'mcp',
  });
});
