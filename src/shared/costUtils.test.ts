import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_USD_TO_THB,
  applyUsageToCostLedger,
  createEmptyCostLedger,
  estimateUsageCost,
  formatThb,
  formatUsd,
} from './costUtils';

test('estimateUsageCost calculates exact USD and THB from token counts for Flash and Flash-Lite TTS', () => {
  const flashLite = estimateUsageCost({
    model: 'gemini-3.8-flash-lite-tts',
    action: 'preview',
    inputTokens: 100,
    outputTokens: 1000,
  });

  // From 2027-01-01: (100 / 1M)*1.00 + (1000 / 1M)*12.00 = 0.0001 + 0.012 = 0.0121
  assert.ok(Math.abs(flashLite.estimatedCostUsd - 0.0121) < 1e-9);
  assert.ok(Math.abs(flashLite.estimatedCostThb - 0.0121 * DEFAULT_USD_TO_THB) < 1e-9);
  assert.equal(flashLite.estimatedFromFallback, false);

  const flashFlagship = estimateUsageCost({
    model: 'gemini-3.8-flash-tts',
    action: 'generate',
    inputTokens: 100,
    outputTokens: 1000,
  });
  // Flash flagship ($18/1M) costs more than Flash-Lite ($12/1M)
  // (100 / 1M)*1.00 + (1000 / 1M)*18.00 = 0.0181
  assert.ok(Math.abs(flashFlagship.estimatedCostUsd - 0.0181) < 1e-9);
  assert.ok(flashFlagship.estimatedCostUsd > flashLite.estimatedCostUsd);
});

test('estimateUsageCost returns zero cost for cached voice previews', () => {
  const cached = estimateUsageCost({
    model: 'gemini-3.8-flash-lite-tts',
    action: 'preview',
    cached: true,
  });
  assert.equal(cached.estimatedCostUsd, 0);
  assert.equal(cached.estimatedCostThb, 0);
  assert.equal(cached.cached, true);
});

test('estimateUsageCost falls back gracefully to text length and audio duration when metadata is absent', () => {
  const est = estimateUsageCost({
    model: 'gemini-3.8-flash-tts',
    action: 'generate',
    fallbackTextLength: 150,
    fallbackDurationSec: 10,
  });
  assert.equal(est.inputTokens, 50);
  assert.equal(est.outputTokens, 320);
  assert.equal(est.estimatedFromFallback, true);
  assert.ok(est.estimatedCostUsd > 0);
});

test('applyUsageToCostLedger tracks monthly and cumulative totals and rolls over on new month', () => {
  const janLedger = createEmptyCostLedger('2026-01');
  const u1 = estimateUsageCost({
    model: 'gemini-3.8-flash-tts',
    action: 'generate',
    inputTokens: 100,
    outputTokens: 1000,
  });
  const afterJan = applyUsageToCostLedger(janLedger, u1, '2026-01');
  assert.equal(afterJan.totalCalls, 1);
  assert.equal(afterJan.monthCalls, 1);
  assert.equal(afterJan.monthKey, '2026-01');
  assert.equal(afterJan.monthCostUsd, afterJan.totalCostUsd);

  // Rolling over to 2026-02 preserves all-time total while resetting monthly counter
  const afterFeb = applyUsageToCostLedger(afterJan, u1, '2026-02');
  assert.equal(afterFeb.monthKey, '2026-02');
  assert.equal(afterFeb.totalCalls, 2);
  assert.equal(afterFeb.monthCalls, 1);
  assert.ok(Math.abs(afterFeb.totalCostUsd - u1.estimatedCostUsd * 2) < 1e-9);
  assert.ok(Math.abs(afterFeb.monthCostUsd - u1.estimatedCostUsd) < 1e-9);

  // Cached hit does not increment billed calls
  const cached = estimateUsageCost({ model: 'gemini-3.8-flash-lite-tts', action: 'preview', cached: true });
  const afterCache = applyUsageToCostLedger(afterFeb, cached, '2026-02');
  assert.equal(afterCache.totalCalls, 2);
  assert.equal(afterCache.cachedPreviewHits, 1);
});

test('formatUsd and formatThb format zero, sub-cent, and normal amounts cleanly', () => {
  assert.equal(formatUsd(0), '$0.00');
  assert.equal(formatUsd(0.00005), '<$0.0001');
  assert.equal(formatUsd(0.0024), '$0.0024');
  assert.equal(formatThb(0), '฿0.00');
  assert.equal(formatThb(0.004), '<฿0.01');
  assert.equal(formatThb(0.25), '~฿0.25');
});
