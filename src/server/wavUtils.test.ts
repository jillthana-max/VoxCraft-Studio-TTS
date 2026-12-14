import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSilencePcm,
  ensureWavBuffer,
  getWavDurationSeconds,
  isWavBuffer,
  parseWavBuffer,
  pcm16ToWav,
  stitchWavClips,
  trimSilencePcm,
} from './wavUtils';

test('pcm16ToWav creates a valid RIFF/WAVE header with accurate duration', () => {
  // 24000 samples * 2 bytes = 48000 bytes = exactly 1.00 second at 24kHz mono 16-bit
  const pcm = Buffer.alloc(48000, 1);
  const wav = pcm16ToWav(pcm, 24000, 1, 16);

  assert.equal(isWavBuffer(wav), true);
  assert.equal(wav.length, 44 + 48000);
  assert.equal(getWavDurationSeconds(wav), 1);

  const parsed = parseWavBuffer(wav);
  assert.equal(parsed.sampleRate, 24000);
  assert.equal(parsed.channels, 1);
  assert.equal(parsed.bitsPerSample, 16);
  assert.equal(parsed.pcmData.length, 48000);
});

test('ensureWavBuffer wraps raw PCM but leaves existing WAV intact', () => {
  const raw = Buffer.alloc(24000);
  assert.equal(isWavBuffer(raw), false);

  const wrapped = ensureWavBuffer(raw);
  assert.equal(isWavBuffer(wrapped), true);
  assert.equal(wrapped.length, 44 + 24000);

  const alreadyWav = ensureWavBuffer(wrapped);
  assert.equal(alreadyWav.length, wrapped.length);
});

test('createSilencePcm computes exact byte length for silence duration', () => {
  const silence500ms = createSilencePcm(500, 24000, 1, 16);
  // 0.5s * 24000 * 2 bytes = 24000 bytes
  assert.equal(silence500ms.length, 24000);
  assert.equal(silence500ms.every((b) => b === 0), true);
});

test('stitchWavClips joins multiple clips with exact silence gaps', () => {
  const clipA = pcm16ToWav(Buffer.alloc(48000, 2)); // 1.0s
  const clipB = pcm16ToWav(Buffer.alloc(24000, 3)); // 0.5s

  const { wav, durationSec } = stitchWavClips([
    { wav: clipA, pauseAfterMs: 500 }, // +0.5s silence
    { wav: clipB, pauseAfterMs: 1000 }, // trailing pause ignored on last clip
  ]);

  assert.equal(isWavBuffer(wav), true);
  assert.equal(durationSec, 2);
  const parsed = parseWavBuffer(wav);
  // 1.0s + 0.5s + 0.5s = 2.0s = 96000 bytes
  assert.equal(parsed.pcmData.length, 96000);
});

/** PCM16 mono at 24 kHz: `silentMs` of zeros, `loudMs` of a loud square wave, `silentMs` of zeros. */
function paddedTone(silentMs: number, loudMs: number): Buffer {
  const n = (ms: number) => Math.round((24000 * ms) / 1000);
  const buf = Buffer.alloc((n(silentMs) * 2 + n(loudMs)) * 2);
  for (let i = 0; i < n(loudMs); i++) {
    buf.writeInt16LE(i % 2 ? 8000 : -8000, (n(silentMs) + i) * 2);
  }
  return buf;
}

test('trimSilencePcm cuts leading and trailing silence but keeps a short edge', () => {
  const pcm = paddedTone(500, 1000);
  const trimmed = trimSilencePcm(pcm, { sampleRate: 24000, channels: 1, keepMs: 60 });
  const sec = trimmed.length / 48000;
  assert.ok(Math.abs(sec - 1.12) < 0.01, `got ${sec}`);
});

test('trimSilencePcm leaves an all-silent clip untouched', () => {
  const pcm = Buffer.alloc(48000);
  assert.equal(trimSilencePcm(pcm, { sampleRate: 24000, channels: 1 }).length, 48000);
});

test('stitchWavClips trims clip edges and reports where each clip sits', () => {
  const a = pcm16ToWav(paddedTone(400, 1000));
  const b = pcm16ToWav(paddedTone(400, 500));
  const out = stitchWavClips([{ wav: a, pauseAfterMs: 300 }, { wav: b }], { trimSilence: true, keepMs: 0 });
  assert.equal(out.segments.length, 2);
  assert.deepEqual(out.segments[0], { startSec: 0, endSec: 1 });
  assert.deepEqual(out.segments[1], { startSec: 1.3, endSec: 1.8 });
  assert.equal(out.durationSec, 1.8);
});

test('stitchWavClips without trimSilence keeps clips as they are', () => {
  const a = pcm16ToWav(paddedTone(400, 1000));
  const out = stitchWavClips([{ wav: a }]);
  assert.equal(out.durationSec, 1.8);
  assert.deepEqual(out.segments, [{ startSec: 0, endSec: 1.8 }]);
});
