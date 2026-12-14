import test from 'node:test';
import assert from 'node:assert/strict';
import { firstSentence, formatCredits } from './creditFormat.ts';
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

test('firstSentence cuts at the first sentence end and caps at 200', () => {
  assert.equal(firstSentence('Hello there. How are you?'), 'Hello there.');
  assert.equal(firstSentence('สวัสดีค่ะ\nวันนี้อากาศดี'), 'สวัสดีค่ะ');
  assert.equal(firstSentence('Wow! Great'), 'Wow!');
  assert.equal(firstSentence('สวัสดีค่ะ วันนี้อากาศดี'), 'สวัสดีค่ะ');
  assert.equal(firstSentence('Hello world and more'), 'Hello world and more');
  assert.equal(firstSentence('  no end mark here  '), 'no end mark here');
  assert.equal(firstSentence('ก'.repeat(500)).length, 200);
  assert.equal(firstSentence(''), '');
});
