import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptNaturalized,
  naturalizeBillableChars,
  naturalizeInstruction,
  resolveNaturalVoiceTags,
  validateNaturalizeRequest,
} from './naturalVoice.ts';
import { DEFAULT_PRICING, quoteDirect } from '../shared/pricing.ts';

test('acceptNaturalized keeps the model text when only tags were added', () => {
  const original = 'สวัสดีค่ะ วันนี้อากาศดีมาก';
  const proposed = '<breath> สวัสดีค่ะ [พัก 0.5 วิ] วันนี้อากาศดีมาก <laugh>';
  assert.equal(acceptNaturalized(original, proposed), proposed);
});

test('acceptNaturalized falls back to the original when words changed', () => {
  assert.equal(acceptNaturalized('สวัสดีค่ะ', 'สวัสดีครับ <breath>'), 'สวัสดีค่ะ');
});

test('acceptNaturalized rejects unknown bracket tags the model invented', () => {
  assert.equal(acceptNaturalized('hello there', '[excited] hello there'), 'hello there');
});

test('acceptNaturalized caps pauses from the model at 1 s and writes them in Thai form', () => {
  assert.equal(acceptNaturalized('a b', 'a [pause 2.5s] b'), 'a [พัก 1 วิ] b');
});

test('acceptNaturalized ignores spacing differences', () => {
  assert.equal(acceptNaturalized('a  b', 'a <breath>b'), 'a <breath>b');
});

test('validateNaturalizeRequest keeps segment count and order', () => {
  const r = validateNaturalizeRequest({ segments: ['one', ' two '], language: 'th' });
  assert.deepEqual(r, { ok: true, data: { segments: ['one', 'two'], language: 'th' } });
});

test('validateNaturalizeRequest refuses empty input and more than 30 segments', () => {
  assert.equal(validateNaturalizeRequest({ segments: [] }).ok, false);
  assert.equal(validateNaturalizeRequest({ segments: ['  '] }).ok, false);
  assert.equal(validateNaturalizeRequest({ segments: Array(31).fill('x') }).ok, false);
  assert.equal(validateNaturalizeRequest(null).ok, false);
});

test('validateNaturalizeRequest refuses non-string segments', () => {
  assert.equal(validateNaturalizeRequest({ segments: ['a', 5] }).ok, false);
});

test('naturalizeBillableChars sums segment lengths and matches web quoteDirect (7 credits / 100 chars)', () => {
  const segs = ['a'.repeat(120), 'b'.repeat(80)];
  const chars = naturalizeBillableChars(segs);
  assert.equal(chars, 200);
  assert.equal(quoteDirect(DEFAULT_PRICING, chars), 14);
});

test('acceptNaturalized strips disallowed vocal tags while preserving words, allowed tags, and pauses', () => {
  const original = 'สวัสดีค่ะ วันนี้อากาศดีมาก';
  const proposed = '<breath> สวัสดีค่ะ <laugh> [พัก 0.5 วิ] วันนี้อากาศดีมาก <sigh>';
  assert.equal(
    acceptNaturalized(original, proposed, ['breath', 'sigh']),
    '<breath> สวัสดีค่ะ [พัก 0.5 วิ] วันนี้อากาศดีมาก <sigh>',
  );
  // Empty allowed list strips all vocal tags, keeps pauses
  assert.equal(
    acceptNaturalized(original, proposed, []),
    'สวัสดีค่ะ [พัก 0.5 วิ] วันนี้อากาศดีมาก',
  );
});

test('stripDisallowedVocalTags and acceptNaturalized preserve |mhm| and |yeah| backchannel markers', () => {
  const original = '|mhm| สวัสดีค่ะ <laugh> |yeah|';
  // Default (all four allowed) keeps |mhm|, |yeah|, and <laugh>
  assert.equal(acceptNaturalized(original, original), original);
  // Subset ["breath"] removes <laugh> but keeps |mhm| and |yeah|
  assert.equal(
    acceptNaturalized(original, '<breath> |mhm| สวัสดีค่ะ <laugh> |yeah|', ['breath']),
    '<breath> |mhm| สวัสดีค่ะ |yeah|',
  );
  // /api/tts/naturalize fallback path: when model rewords text, returns original unchanged including |mhm|
  assert.equal(
    acceptNaturalized('|mhm| สวัสดีค่ะ', '|mhm| สวัสดีครับ <breath>'),
    '|mhm| สวัสดีค่ะ',
  );
});

test('naturalizeInstruction tells the model which vocal tags are allowed and forbids the rest', () => {
  const subset = naturalizeInstruction('Thai', ['breath', 'sigh']);
  assert.match(subset, /<breath>/);
  assert.match(subset, /<sigh>/);
  assert.match(subset, /forbidden/i);

  const empty = naturalizeInstruction('Thai', []);
  assert.match(empty, /forbidden|do NOT insert any vocal tags/i);
  assert.match(empty, /\[พัก N วิ\]/);
});

test('resolveNaturalVoiceTags follows explicit argument > key default > all four', () => {
  assert.deepEqual(resolveNaturalVoiceTags(['laugh', 'breath'], ['breath', 'sigh']), {
    tags: ['breath', 'laugh'],
    source: 'argument',
  });
  assert.deepEqual(resolveNaturalVoiceTags([], ['breath', 'sigh']), {
    tags: [],
    source: 'argument',
  });
  assert.deepEqual(resolveNaturalVoiceTags(undefined, ['sigh', 'breath']), {
    tags: ['breath', 'sigh'],
    source: 'key_default',
  });
  assert.deepEqual(resolveNaturalVoiceTags(undefined, []), {
    tags: [],
    source: 'key_default',
  });
  assert.deepEqual(resolveNaturalVoiceTags(undefined, undefined), {
    tags: ['breath', 'sigh', 'laugh', 'gasp'],
    source: 'all',
  });
});
