import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PACKS,
  DEFAULT_PRICING,
  PricingError,
  quoteDirect,
  quoteSpeak,
  quoteTranscribe,
  quoteVoiceCreation,
  ttsCostPer100CharsUsd,
  validatePacks,
  validatePricingTable,
} from './pricing.ts';

const TTS = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof PricingError ? err.code : 'not-pricing-error';
  }
  return undefined;
}

test('default TTS prices equal ceil(cost × 34.5 × 4 × 100)', () => {
  for (const m of TTS) {
    assert.equal(DEFAULT_PRICING.ttsPer100Chars[m], Math.ceil(ttsCostPer100CharsUsd(m) * 34.5 * 4 * 100), m);
  }
  assert.deepEqual(TTS.map((m) => DEFAULT_PRICING.ttsPer100Chars[m]), [40, 27, 45, 89]);
  assert.equal(DEFAULT_PRICING.directPer100Chars, 7);
  assert.equal(DEFAULT_PRICING.transcribePerMinute, 20);
  assert.equal(DEFAULT_PRICING.clone, 1000);
  assert.equal(DEFAULT_PRICING.design, 500);
  assert.equal(DEFAULT_PRICING.minCharge, 10);
  assert.equal(DEFAULT_PRICING.maxChars, 5000);
  assert.equal(DEFAULT_PRICING.maxTranscribeSec, 600);
  assert.equal(DEFAULT_PRICING.multiplier, 4);
});

test('default packs', () => {
  assert.deepEqual(DEFAULT_PACKS, [
    { id: 'p100', thb: 100, credits: 10000 },
    { id: 'p300', thb: 300, credits: 31500 },
    { id: 'p500', thb: 500, credits: 55000 },
    { id: 'p1000', thb: 1000, credits: 115000 },
  ]);
});

test('quoteSpeak applies minimum charge', () => {
  assert.equal(quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', 5), 10);
});

test('quoteSpeak rounds up', () => {
  assert.equal(quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', 101), 41);
});

test('quoteSpeak rejects unknown model', () => {
  assert.equal(codeOf(() => quoteSpeak(DEFAULT_PRICING, 'nope', 10)), 'UNKNOWN_MODEL');
});

test('quoteSpeak rejects 5001 chars', () => {
  assert.equal(codeOf(() => quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', 5001)), 'TEXT_TOO_LONG');
});

test('quoteSpeak rejects 0 chars', () => {
  assert.equal(codeOf(() => quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', 0)), 'EMPTY_TEXT');
});

test('quoteDirect uses the director rate with minimum', () => {
  assert.equal(quoteDirect(DEFAULT_PRICING, 1000), 70);
  assert.equal(quoteDirect(DEFAULT_PRICING, 10), 10);
  assert.equal(codeOf(() => quoteDirect(DEFAULT_PRICING, 6000)), 'TEXT_TOO_LONG');
});

test('quoteTranscribe bills by bytes when the declared duration is too short', () => {
  assert.equal(codeOf(() => quoteTranscribe(DEFAULT_PRICING, 1, 5_000_000)), 'AUDIO_TOO_LONG');
  assert.deepEqual(quoteTranscribe(DEFAULT_PRICING, 60, 100_000), { credits: 20, billedSec: 60 });
  assert.deepEqual(quoteTranscribe(DEFAULT_PRICING, 1, 480_000), { credits: 40, billedSec: 120 });
});

test('quoteVoiceCreation', () => {
  assert.equal(quoteVoiceCreation(DEFAULT_PRICING, 'clone'), 1000);
  assert.equal(quoteVoiceCreation(DEFAULT_PRICING, 'design'), 500);
});

test('validatePricingTable accepts the default and rejects fractional or negative prices', () => {
  assert.equal(validatePricingTable(DEFAULT_PRICING).ok, true);
  const frac = { ...DEFAULT_PRICING, clone: 10.5 };
  assert.equal(validatePricingTable(frac).ok, false);
  const neg = { ...DEFAULT_PRICING, ttsPer100Chars: { ...DEFAULT_PRICING.ttsPer100Chars, 'gemini-3.8-flash-tts': -1 } };
  assert.equal(validatePricingTable(neg).ok, false);
  assert.equal(validatePricingTable({ ...DEFAULT_PRICING, maxChars: 50000 }).ok, false);
  assert.equal(validatePricingTable(null).ok, false);
});

test('validatePacks rejects duplicate ids', () => {
  assert.equal(validatePacks(DEFAULT_PACKS).ok, true);
  assert.equal(validatePacks([{ id: 'a', thb: 1, credits: 1 }, { id: 'a', thb: 2, credits: 2 }]).ok, false);
  assert.equal(validatePacks([{ id: 'Bad Id', thb: 1, credits: 1 }]).ok, false);
  assert.equal(validatePacks([]).ok, false);
});
