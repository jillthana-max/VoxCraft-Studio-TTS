import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PAUSE_SEC,
  PAUSE_BILL_CHARS_PER_SEC,
  billableTextChars,
  clampAutoPauses,
  formatPauseTag,
  pauseSeconds,
  spokenText,
  toModelPauseTags,
} from './pauseTags.ts';

test('formatPauseTag writes the Thai form shown in the script box', () => {
  assert.equal(formatPauseTag(0.8), '[พัก 0.8 วิ]');
  assert.equal(formatPauseTag(1), '[พัก 1 วิ]');
  assert.equal(formatPauseTag(9), `[พัก ${MAX_PAUSE_SEC} วิ]`);
});

test('toModelPauseTags converts Thai tags to [pause Xs] and caps at 3 s', () => {
  assert.equal(toModelPauseTags('สวัสดี [พัก 0.8 วิ] ค่ะ'), 'สวัสดี [pause 0.8s] ค่ะ');
  assert.equal(toModelPauseTags('a [พัก 1 วินาที] b'), 'a [pause 1s] b');
  assert.equal(toModelPauseTags('a [พัก1วิ] b'), 'a [pause 1s] b');
  assert.equal(toModelPauseTags('a [pause 7s] b'), 'a [pause 3s] b');
  assert.equal(toModelPauseTags('a [พัก 10 วิ] b'), 'a [pause 3s] b');
  assert.equal(toModelPauseTags('ไม่มีแท็ก'), 'ไม่มีแท็ก');
});

test('a zero-second tag is removed instead of sent', () => {
  assert.equal(toModelPauseTags('a [พัก 0 วิ] b'), 'a b');
});

test('pauseSeconds sums capped pauses of both forms', () => {
  assert.equal(pauseSeconds('a [พัก 0.5 วิ] b [pause 1s] c [พัก 8 วิ]'), 0.5 + 1 + 3);
  assert.equal(pauseSeconds('none'), 0);
});

test('spokenText drops pause tags and vocal tags', () => {
  assert.equal(spokenText('สวัสดี <breath> ค่ะ [พัก 1 วิ] ลาก่อน'), 'สวัสดี ค่ะ ลาก่อน');
});

test('billableTextChars bills text without pause tags plus 10 chars per pause second', () => {
  assert.equal(PAUSE_BILL_CHARS_PER_SEC, 10);
  const text = 'สวัสดี [พัก 1.5 วิ] ค่ะ';
  assert.equal(billableTextChars(text), 'สวัสดี  ค่ะ'.length + 15);
  assert.equal(billableTextChars('abc'), 3);
});

test('a pause of 0.05 s still bills at least one char', () => {
  assert.equal(billableTextChars('a[pause 0.05s]'), 1 + 1);
});

test('clampAutoPauses caps tags written by the auto director at 1 s', () => {
  assert.equal(clampAutoPauses('a [พัก 2.5 วิ] b [pause 0.4s] c'), 'a [พัก 1 วิ] b [พัก 0.4 วิ] c');
});
