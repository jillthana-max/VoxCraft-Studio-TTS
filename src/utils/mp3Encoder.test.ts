import test from 'node:test';
import assert from 'node:assert/strict';
import { pcm16ToWav } from '../server/wavUtils';
import { encodeWavBytesToMp3, parseWavPcm16 } from './mp3Encoder';

test('parseWavPcm16 reads sample rate, channels, and sample count accurately', () => {
  const sampleRate = 24000;
  const samples = new Int16Array(sampleRate / 2); // 0.5s sine wave
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000);
  }
  const pcmBuf = Buffer.from(samples.buffer);
  const wavBuf = pcm16ToWav(pcmBuf, sampleRate);

  const parsed = parseWavPcm16(new Uint8Array(wavBuf));
  assert.ok(parsed);
  assert.equal(parsed.channels, 1);
  assert.equal(parsed.sampleRate, 24000);
  assert.equal(parsed.left.length, samples.length);
  assert.equal(parsed.left[100], samples[100]);
});

test('encodeWavBytesToMp3 produces valid MP3 frame bytes smaller than source WAV', () => {
  const sampleRate = 24000;
  const samples = new Int16Array(sampleRate); // 1 second of audio
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 15000);
  }
  const wavBuf = pcm16ToWav(Buffer.from(samples.buffer), sampleRate);
  const mp3Bytes = encodeWavBytesToMp3(new Uint8Array(wavBuf), 128);

  assert.ok(mp3Bytes.byteLength > 1000, 'MP3 output should have real encoded frames');
  assert.ok(mp3Bytes.byteLength < wavBuf.byteLength, 'MP3 should be smaller than uncompressed WAV');
  // Standard MPEG audio frame sync starts with 0xFF and top 3 bits of byte 1 set (0xE0)
  assert.equal(mp3Bytes[0], 0xff);
  assert.equal((mp3Bytes[1] & 0xe0) === 0xe0, true);
});
