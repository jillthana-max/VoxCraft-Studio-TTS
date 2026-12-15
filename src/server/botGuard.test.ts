import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectFingerprint,
  buildSpeakFingerprint,
  checkBotLimits,
  createInFlightDeduper,
  parseBotLimits,
} from './botGuard.ts';
import { createEmptyBotUsageLedger } from './botArchiveUtils.ts';
import type { BotSpeakInput } from './botMcp.ts';

const base: BotSpeakInput = {
  text: 'สวัสดี',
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

test('speak fingerprint is identical for identical requests regardless of responseType and forceNew', () => {
  assert.equal(
    buildSpeakFingerprint(base),
    buildSpeakFingerprint({ ...base, responseType: 'audio', forceNew: true }),
  );
});

test('speak fingerprint changes when any generation input changes', () => {
  const a = buildSpeakFingerprint(base);
  for (const change of [
    { text: 'สวัสดีค่ะ' },
    { voice: 'Puck' },
    { language: 'en' },
    { emotion: 'warm' },
    { style: 'slow' },
    { speed: 1.1 },
    { model: 'gemini-3.8-flash-lite-tts' as const },
    { ultraHuman: false },
    { format: 'wav' as const },
  ]) {
    assert.notEqual(buildSpeakFingerprint({ ...base, ...change }), a, JSON.stringify(change));
  }
});

test('direct fingerprint depends on segments and language, and uses a v2 prefix', () => {
  const d = { segments: ['x', 'y'], language: 'th' };
  const fp = buildDirectFingerprint(d);
  assert.ok(fp.startsWith('direct2_'));
  assert.equal(fp, buildDirectFingerprint({ segments: ['x', 'y'], language: 'th' }));
  assert.notEqual(fp, buildDirectFingerprint({ segments: ['x'], language: 'th' }));
  assert.notEqual(fp, buildDirectFingerprint({ segments: ['x', 'y'], language: 'en' }));
  assert.notEqual(fp, buildSpeakFingerprint(base));
});

test('in-flight deduper runs identical concurrent work once and shares the result', async () => {
  const dedupe = createInFlightDeduper<string>();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const work = async () => {
    calls += 1;
    await gate;
    return 'audio';
  };
  const p1 = dedupe.run('k', work);
  const p2 = dedupe.run('k', work);
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(r1, { value: 'audio', shared: false });
  assert.deepEqual(r2, { value: 'audio', shared: true });
  // finished work is forgotten: the next call runs again
  await dedupe.run('k', work);
  assert.equal(calls, 2);
});

test('in-flight deduper forgets failed work so a retry can run', async () => {
  const dedupe = createInFlightDeduper<string>();
  await assert.rejects(dedupe.run('k', async () => { throw new Error('boom'); }));
  const r = await dedupe.run('k', async () => 'ok');
  assert.deepEqual(r, { value: 'ok', shared: false });
});

test('parseBotLimits uses defaults and reads env overrides', () => {
  assert.deepEqual(parseBotLimits({}), {
    dailySpeakCalls: 300,
    dailyDirectCalls: 300,
    dailyCostThb: 100,
    monthlyCostThb: 1500,
  });
  assert.deepEqual(
    parseBotLimits({
      BOT_LIMIT_DAILY_SPEAK: '5',
      BOT_LIMIT_DAILY_DIRECT: '6',
      BOT_LIMIT_DAILY_THB: '7.5',
      BOT_LIMIT_MONTHLY_THB: 'not-a-number',
    }),
    { dailySpeakCalls: 5, dailyDirectCalls: 6, dailyCostThb: 7.5, monthlyCostThb: 1500 },
  );
});

test('checkBotLimits allows usage under every cap', () => {
  const limits = parseBotLimits({});
  assert.deepEqual(checkBotLimits(createEmptyBotUsageLedger(), limits, 'speak'), { allowed: true });
});

test('checkBotLimits blocks speech when the daily speech count is reached', () => {
  const limits = { ...parseBotLimits({}), dailySpeakCalls: 2 };
  const ledger = { ...createEmptyBotUsageLedger(), daySpeakCalls: 2 };
  const result = checkBotLimits(ledger, limits, 'speak');
  assert.equal(result.allowed, false);
  assert.equal(result.allowed === false && result.code, 'BOT_DAILY_SPEAK_LIMIT');
  // direct scripting has its own counter
  assert.deepEqual(checkBotLimits(ledger, limits, 'direct'), { allowed: true });
});

test('checkBotLimits blocks direct scripting when the daily direct count is reached', () => {
  const limits = { ...parseBotLimits({}), dailyDirectCalls: 1 };
  const ledger = { ...createEmptyBotUsageLedger(), dayDirectCalls: 1 };
  const result = checkBotLimits(ledger, limits, 'direct');
  assert.equal(result.allowed === false && result.code, 'BOT_DAILY_DIRECT_LIMIT');
});

test('checkBotLimits blocks both kinds when the daily or monthly cost is reached', () => {
  const limits = { ...parseBotLimits({}), dailyCostThb: 10, monthlyCostThb: 50 };
  const daily = { ...createEmptyBotUsageLedger(), dayCostThb: 10 };
  const d = checkBotLimits(daily, limits, 'speak');
  assert.equal(d.allowed === false && d.code, 'BOT_DAILY_COST_LIMIT');
  assert.equal(checkBotLimits(daily, limits, 'direct').allowed, false);
  const monthly = { ...createEmptyBotUsageLedger(), monthCostThb: 50 };
  const r = checkBotLimits(monthly, limits, 'direct');
  assert.equal(r.allowed === false && r.code, 'BOT_MONTHLY_COST_LIMIT');
});
