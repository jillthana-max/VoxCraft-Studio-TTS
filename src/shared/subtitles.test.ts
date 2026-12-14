import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHARS_PER_SEC,
  buildCues,
  calibrateCharsPerSec,
  estimateSpeechSec,
  formatSrtTime,
  srtForRecord,
  toSrt,
} from './subtitles.ts';

test('formatSrtTime writes hh:mm:ss,mmm', () => {
  assert.equal(formatSrtTime(0), '00:00:00,000');
  assert.equal(formatSrtTime(61.5), '00:01:01,500');
  assert.equal(formatSrtTime(3723.0456), '01:02:03,046');
});

test('one short segment becomes one cue over its exact time, tags removed', () => {
  const cues = buildCues([{ text: 'สวัสดีค่ะ <breath>', startSec: 0.5, endSec: 2 }]);
  assert.deepEqual(cues, [{ text: 'สวัสดีค่ะ', startSec: 0.5, endSec: 2 }]);
});

test('segments keep their own server times', () => {
  const cues = buildCues([
    { text: 'one', startSec: 0, endSec: 1 },
    { text: 'two', startSec: 1.4, endSec: 2.4 },
  ]);
  assert.deepEqual(cues.map((c) => [c.text, c.startSec, c.endSec]), [['one', 0, 1], ['two', 1.4, 2.4]]);
});

test('a pause tag splits a cue and its seconds are not given to words', () => {
  // 4 s total, 1 s pause, 3 s of speech shared 1:2 by characters
  const cues = buildCues([{ text: 'aaaa [พัก 1 วิ] bbbbbbbb', startSec: 0, endSec: 4 }]);
  assert.deepEqual(cues, [
    { text: 'aaaa', startSec: 0, endSec: 1 },
    { text: 'bbbbbbbb', startSec: 2, endSec: 4 },
  ]);
});

test('a long segment is split into cues of at most maxChars at spaces, times by characters', () => {
  const words = Array.from({ length: 10 }, () => 'abcdefghi').join(' '); // 10 × 9 chars
  const cues = buildCues([{ text: words, startSec: 0, endSec: 10 }], { maxChars: 30 });
  assert.ok(cues.length >= 3);
  for (const c of cues) assert.ok(c.text.length <= 30, c.text);
  assert.equal(cues[0].startSec, 0);
  assert.equal(cues[cues.length - 1].endSec, 10);
  for (let i = 1; i < cues.length; i++) assert.equal(cues[i].startSec, cues[i - 1].endSec);
});

test('toSrt numbers cues from 1 with blank lines between them', () => {
  const srt = toSrt([
    { text: 'one', startSec: 0, endSec: 1 },
    { text: 'two', startSec: 1.25, endSec: 2 },
  ]);
  assert.equal(srt, '1\n00:00:00,000 --> 00:00:01,000\none\n\n2\n00:00:01,250 --> 00:00:02,000\ntwo\n');
});

test('estimateSpeechSec counts spoken chars, pause tags and gaps between segments', () => {
  const sec = estimateSpeechSec(
    [
      { text: 'a'.repeat(26) + ' [พัก 1 วิ]', pauseAfterMs: 500 },
      { text: 'b'.repeat(13), pauseAfterMs: 900 },
    ],
    13,
  );
  // 2 s + 1 s pause + 0.5 s gap + 1 s; the last gap is not played
  assert.equal(sec, 4.5);
});

test('calibrateCharsPerSec learns from history and falls back to the default', () => {
  assert.equal(calibrateCharsPerSec([]), DEFAULT_CHARS_PER_SEC);
  const learned = calibrateCharsPerSec([
    { text: 'a'.repeat(300), durationSec: 20 },
    { text: 'b'.repeat(300), durationSec: 20 },
  ]);
  assert.equal(learned, 15);
  // nonsense values are clamped
  assert.equal(calibrateCharsPerSec([{ text: 'a'.repeat(1000), durationSec: 2 }]), 25);
});

test('srtForRecord uses the timeline when present', () => {
  const srt = srtForRecord({
    durationSec: 9,
    segments: [{ text: 'ignored' }],
    timeline: [{ text: 'hello', startSec: 0.2, endSec: 1 }],
  });
  assert.equal(srt, '1\n00:00:00,200 --> 00:00:01,000\nhello\n');
});

test('srtForRecord without a timeline spreads all segment text over the whole duration', () => {
  const srt = srtForRecord({ durationSec: 2, segments: [{ text: 'aa' }, { text: 'bb' }] });
  assert.equal(srt, '1\n00:00:00,000 --> 00:00:02,000\naa bb\n');
});
