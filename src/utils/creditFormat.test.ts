import test from 'node:test';
import assert from 'node:assert/strict';
import { billableTextChars } from '../shared/pauseTags.ts';
import { PREVIEW_MAX_CHARS, formatCredits, previewSnippet } from './creditFormat.ts';
import { parseCreditError } from './creditEvents.ts';

test('parseCreditError reads the 402 body', () => {
  assert.deepEqual(parseCreditError(402, { code: 'INSUFFICIENT_CREDITS', required: 40, balance: 12 }), {
    kind: 'insufficient',
    required: 40,
    balance: 12,
  });
});

test('parseCreditError ignores other errors', () => {
  assert.equal(parseCreditError(400, { code: 'INSUFFICIENT_CREDITS', required: 1, balance: 0 }), null);
  assert.equal(parseCreditError(402, { code: 'OTHER' }), null);
  assert.equal(parseCreditError(402, null), null);
  assert.equal(parseCreditError(402, { code: 'INSUFFICIENT_CREDITS', required: 'x', balance: 0 }), null);
});

test('formatCredits adds separators', () => {
  assert.equal(formatCredits(1234), '1,234 เครดิต');
  assert.equal(formatCredits(0), '0 เครดิต');
  assert.equal(formatCredits(115000), '115,000 เครดิต');
});

test('previewSnippet keeps a short script whole', () => {
  assert.equal(previewSnippet('  สวัสดีค่ะ วันนี้อากาศดี  '), 'สวัสดีค่ะ วันนี้อากาศดี');
  assert.equal(previewSnippet('Wow! Great'), 'Wow! Great');
  assert.equal(previewSnippet(''), '');
});

test('previewSnippet goes past a short first sentence and ends at a sentence near the limit', () => {
  const s = `Hi. ${'word '.repeat(23)}end. ${'more '.repeat(40)}`;
  assert.equal(previewSnippet(s), `Hi. ${'word '.repeat(23)}end.`);
  // An early sentence end is not a reason to stop: use the last space instead
  const early = previewSnippet(`Hi. ${'word '.repeat(60)}`);
  assert.ok(early.length > 140 && early.length <= PREVIEW_MAX_CHARS, String(early.length));
  assert.ok(early.endsWith('word'));
});

test('previewSnippet does not treat a decimal point as a sentence end', () => {
  const s = `${'a'.repeat(120)} 3.5 ${'b'.repeat(20)} ${'c'.repeat(60)}`;
  assert.equal(previewSnippet(s), `${'a'.repeat(120)} 3.5 ${'b'.repeat(20)}`);
});

test('previewSnippet cuts Thai without spaces between words, not inside one', () => {
  const out = previewSnippet('ภาษาไทย'.repeat(40));
  assert.ok(out.length > 140 && out.length <= PREVIEW_MAX_CHARS);
  assert.match(out, /(ภาษา|ไทย)$/);
});

test('previewSnippet never bills more than the limit and never splits a tag', () => {
  const words = 'สวัสดี <breath> วันนี้ [พัก 0.8 วิ] ';
  for (let pad = 0; pad < 40; pad++) {
    const out = previewSnippet('ก'.repeat(pad) + ' ' + words.repeat(20));
    assert.ok(billableTextChars(out) <= PREVIEW_MAX_CHARS);
    assert.doesNotMatch(out.replace(/<breath>|\[พัก 0\.8 วิ\]/g, ''), /[<>[\]]/, out);
    assert.doesNotMatch(out, /(<breath>|\])$/, 'no paid silence at the end');
  }
  assert.ok(billableTextChars(previewSnippet('ไป [พัก 3 วิ] '.repeat(30))) <= PREVIEW_MAX_CHARS);
  assert.equal(previewSnippet('ก'.repeat(500)).length, PREVIEW_MAX_CHARS);
});
