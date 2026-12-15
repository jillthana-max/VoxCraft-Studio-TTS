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
  detectSilences,
  inspectWavForBilling,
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
  assert.deepEqual(
    out.segments.map(({ startSec, endSec }) => ({ startSec, endSec })),
    [{ startSec: 0, endSec: 1.8 }],
  );
});

/** loud / quiet runs in ms, e.g. [500, 300, 400] = 500 loud, 300 silent, 400 loud */
function runs(pattern: number[]): Buffer {
  const n = (ms: number) => Math.round((24000 * ms) / 1000);
  const total = pattern.reduce((a, ms) => a + n(ms), 0);
  const buf = Buffer.alloc(total * 2);
  let pos = 0;
  pattern.forEach((ms, i) => {
    for (let k = 0; k < n(ms); k++) {
      if (i % 2 === 0) buf.writeInt16LE(k % 2 ? 8000 : -8000, (pos + k) * 2);
    }
    pos += n(ms);
  });
  return buf;
}

test('detectSilences finds quiet gaps of at least 150 ms', () => {
  const pcm = runs([500, 300, 400, 100, 300, 600, 200]);
  const gaps = detectSilences(pcm, { sampleRate: 24000, channels: 1 });
  assert.deepEqual(gaps, [
    { startSec: 0.5, endSec: 0.8 },
    { startSec: 1.6, endSec: 2.2 },
  ]);
});

test("stitchWavClips reports each clip's silences in the final timeline", () => {
  const a = pcm16ToWav(runs([500, 300, 400]));
  const b = pcm16ToWav(runs([300, 200, 300]));
  const out = stitchWavClips([{ wav: a, pauseAfterMs: 500 }, { wav: b }], { trimSilence: true, keepMs: 0 });
  assert.deepEqual(out.segments[0].silences, [{ startSec: 0.5, endSec: 0.8 }]);
  // b starts at 1.2 + 0.5 pause = 1.7; its gap is 0.3..0.5 inside it
  assert.deepEqual(out.segments[1].silences, [{ startSec: 2, endSec: 2.2 }]);
});

test('inspectWavForBilling accepts valid PCM WAVs and computes duration from real bytes', () => {
  const mono = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16); // 1.0s
  const r1 = inspectWavForBilling(mono);
  assert.equal(r1.ok, true);
  if (r1.ok) {
    assert.equal(r1.durationSec, 1);
    assert.equal(r1.channels, 1);
    assert.equal(r1.sampleRate, 24000);
    assert.equal(r1.bitsPerSample, 16);
    assert.equal(r1.dataBytes, 48000);
  }

  // 48kHz stereo 16-bit = 192000 bytes/sec → 96000 bytes = 0.5s
  const stereo = pcm16ToWav(Buffer.alloc(96000), 48000, 2, 16);
  const r2 = inspectWavForBilling(stereo);
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.durationSec, 0.5);
    assert.equal(r2.channels, 2);
  }
});

test('inspectWavForBilling bills actual bytes after data chunk when header under-declares data size', () => {
  // Real audio is 10s (480,000 bytes at 24kHz mono 16-bit), but attacker sets data chunk size to 480 bytes (0.01s)
  const wav = pcm16ToWav(Buffer.alloc(480000), 24000, 1, 16);
  wav.writeUInt32LE(480, 40);
  const r = inspectWavForBilling(wav);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.dataBytes, 480000);
    assert.equal(r.durationSec, 10);
  }
});

test('inspectWavForBilling rejects malformed or spoofed WAV headers', () => {
  // Not RIFF/WAVE
  assert.equal(inspectWavForBilling(Buffer.from('not a wav file at all')).ok, false);

  // Spoofed channel count (e.g. 64 channels to shrink duration 64x)
  const badChannels = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16);
  badChannels.writeUInt16LE(64, 22);
  badChannels.writeUInt32LE(24000 * 64 * 2, 28);
  badChannels.writeUInt16LE(64 * 2, 32);
  assert.equal(inspectWavForBilling(badChannels).ok, false);

  // Zero channels
  const zeroChannels = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16);
  zeroChannels.writeUInt16LE(0, 22);
  assert.equal(inspectWavForBilling(zeroChannels).ok, false);

  // Non-PCM audioFormat (e.g. ADPCM / compressed)
  const nonPcm = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16);
  nonPcm.writeUInt16LE(6, 20);
  assert.equal(inspectWavForBilling(nonPcm).ok, false);

  // Out-of-range sample rate
  const badRate = pcm16ToWav(Buffer.alloc(48000), 96000, 1, 16);
  assert.equal(inspectWavForBilling(badRate).ok, false);

  // Unsupported bitsPerSample
  const badBits = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16);
  badBits.writeUInt16LE(12, 34);
  assert.equal(inspectWavForBilling(badBits).ok, false);

  // Inconsistent byteRate
  const badByteRate = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16);
  badByteRate.writeUInt32LE(999999, 28);
  assert.equal(inspectWavForBilling(badByteRate).ok, false);

  // Truncated data chunk (header claims more bytes than exist)
  const truncated = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16).subarray(0, 1000);
  assert.equal(inspectWavForBilling(truncated).ok, false);

  // Empty audio data
  const empty = pcm16ToWav(Buffer.alloc(0), 24000, 1, 16);
  assert.equal(inspectWavForBilling(empty).ok, false);

  // Missing data chunk (only RIFF + WAVE + fmt)
  const noData = pcm16ToWav(Buffer.alloc(48000), 24000, 1, 16).subarray(0, 36);
  assert.equal(inspectWavForBilling(noData).ok, false);
});
