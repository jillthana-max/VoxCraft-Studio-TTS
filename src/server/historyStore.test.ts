import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecordingDoc, HISTORY_RETENTION_MS } from './historyStore.ts';
import type { SpeakRequestPayload } from '../shared/types.ts';

const payload: SpeakRequestPayload = {
  model: 'gemini-3.8-flash-tts',
  mode: 'single',
  language: 'th',
  voiceRef: 'Kore',
  secondaryVoiceRef: 'Puck',
  ultraHuman: true,
  globalSpeed: 1,
  segments: [
    { speaker: 'A', text: 'สวัสดี', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 },
    { speaker: 'A', text: 'ครับ', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 },
  ],
};
const meta = { id: 'rec-1', title: 'Hello', voiceName: 'Kore', secondaryVoiceName: 'Puck', autoDirected: false };
const nowMs = Date.UTC(2026, 11, 15, 0, 0);
const base = {
  uid: 'u1', meta, payload, durationSec: 2, fileSizeBytes: 1234,
  storagePath: 'users/u1/audio/rec-1.mp3', audioUrl: 'https://example.com/a', nowMs,
};

test('history retention is 30 days', () => {
  assert.equal(HISTORY_RETENTION_MS, 30 * 86_400_000);
});

test('record doc expires 30 days after creation', () => {
  const doc = buildRecordingDoc(base);
  assert.equal(doc.expiresAtMs, nowMs + 30 * 86_400_000);
  assert.ok(doc.expiresAt instanceof Date);
  assert.equal((doc.expiresAt as Date).getTime(), nowMs + 30 * 86_400_000);
  assert.equal(doc.createdAtMs, nowMs);
});

test('record doc sanitizes id and clamps title to 160 and scriptText to 15000', () => {
  const doc = buildRecordingDoc({
    ...base,
    meta: { ...meta, id: 'rec/../x', title: 'T'.repeat(500) },
    payload: { ...payload, segments: [{ ...payload.segments[0], text: 'a'.repeat(20000) }] },
  });
  assert.match(String(doc.id), /^[a-zA-Z0-9_-]+$/);
  assert.equal(String(doc.title).length, 160);
  assert.equal(String(doc.scriptText).length, 15000);
});

test('record doc joins segment text and stores the audio location', () => {
  const doc = buildRecordingDoc(base);
  assert.equal(doc.scriptText, 'สวัสดี\n\nครับ');
  assert.equal(doc.storagePath, 'users/u1/audio/rec-1.mp3');
  assert.equal(doc.audioUrl, 'https://example.com/a');
  assert.equal(doc.audioFormat, 'mp3');
  assert.equal(doc.uid, 'u1');
});

test('record doc stores secondary voice only in dual mode', () => {
  assert.equal(buildRecordingDoc(base).secondaryVoiceRef, '');
  const dual = buildRecordingDoc({ ...base, payload: { ...payload, mode: 'dual' } });
  assert.equal(dual.secondaryVoiceRef, 'Puck');
  assert.equal(dual.secondaryVoiceName, 'Puck');
});

test('record doc stores each segment with its time for subtitles', () => {
  const doc = buildRecordingDoc({
    ...base,
    segmentTimes: [{ startSec: 0, endSec: 1.2 }, { startSec: 1.5, endSec: 2 }],
  });
  assert.deepEqual(doc.timeline, [
    { text: 'สวัสดี', startSec: 0, endSec: 1.2 },
    { text: 'ครับ', startSec: 1.5, endSec: 2 },
  ]);
});

test('record doc has no timeline when the times do not match the segments', () => {
  assert.equal(buildRecordingDoc(base).timeline, undefined);
  assert.equal(buildRecordingDoc({ ...base, segmentTimes: [{ startSec: 0, endSec: 1 }] }).timeline, undefined);
});

test('record doc keeps measured silences with each timeline segment', () => {
  const doc = buildRecordingDoc({
    ...base,
    segmentTimes: [
      { startSec: 0, endSec: 1.2, silences: [{ startSec: 0.4, endSec: 0.6 }] },
      { startSec: 1.5, endSec: 2 },
    ],
  });
  const timeline = doc.timeline as Array<{ silences?: unknown }>;
  assert.deepEqual(timeline[0].silences, [{ startSec: 0.4, endSec: 0.6 }]);
  assert.equal(timeline[1].silences, undefined);
});
