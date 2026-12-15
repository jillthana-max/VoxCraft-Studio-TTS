import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_TOKENS_PER_SEC,
  measureAudioDuration,
  parseMp3Duration,
  parseMp4Duration,
  parseOggDuration,
  parseWebmDuration,
} from './audioDuration.ts';
import { pcm16ToWav } from './wavUtils.ts';
import { DEFAULT_PRICING, PricingError, quoteTranscribe } from '../shared/pricing.ts';

// --- Minimal binary fixture builders (no large binaries committed) ---

/** Builds an MPEG-1 Layer III (MP3) buffer with N frames at 32 kbps / 44100 Hz (1152 samples/frame). */
function makeMp3Fixture(frameCount: number, withId3v2 = false): Buffer {
  // Header: sync 0xFFE, MPEG1 (3), Layer III (1), no CRC (1) => 0xFF 0xFB
  // Bitrate index 1 (32 kbps) => 0x10; SampleRate index 0 (44100 Hz) => 0x00; padding 0 => 0x10
  // Channel mode mono (3) => 0xC0
  // frameSize = floor(144 * 32000 / 44100) + 0 = 104 bytes
  const frameSize = Math.floor((144 * 32000) / 44100);
  const frame = Buffer.alloc(frameSize);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x10;
  frame[3] = 0xc0;

  const chunks: Buffer[] = [];
  if (withId3v2) {
    // 10-byte ID3v2.3 header + 20 bytes dummy tag payload (syncsafe size = 20)
    const id3 = Buffer.alloc(30);
    id3.write('ID3', 0, 'ascii');
    id3[3] = 3; // v2.3
    id3[9] = 20;
    chunks.push(id3);
  }
  for (let i = 0; i < frameCount; i += 1) {
    chunks.push(frame);
  }
  return Buffer.concat(chunks);
}

/** Builds a minimal Ogg/Opus buffer with OpusHead BOS page + one audio page with given granule. */
function makeOggOpusFixture(durationSec: number, preSkip = 312): Buffer {
  const opusHead = Buffer.alloc(19);
  opusHead.write('OpusHead', 0, 'ascii');
  opusHead[8] = 1; // version
  opusHead[9] = 1; // channels
  opusHead.writeUInt16LE(preSkip, 10);
  opusHead.writeUInt32LE(48000, 12);

  function buildPage(headerType: number, granule: bigint, serial: number, seq: number, payload: Buffer): Buffer {
    const segCount = payload.length > 0 ? 1 : 0;
    const header = Buffer.alloc(27 + segCount);
    header.write('OggS', 0, 'ascii');
    header[4] = 0; // version
    header[5] = headerType;
    header.writeBigInt64LE(granule, 6);
    header.writeUInt32LE(serial, 14);
    header.writeUInt32LE(seq, 18);
    header.writeUInt32LE(0, 22); // CRC unused for duration parsing
    header[26] = segCount;
    if (segCount === 1) header[27] = payload.length;
    return Buffer.concat([header, payload]);
  }

  const page0 = buildPage(0x02, 0n, 1, 0, opusHead); // BOS
  const granule = BigInt(Math.round(durationSec * 48000)) + BigInt(preSkip);
  const page1 = buildPage(0x04, granule, 1, 1, Buffer.from([0xf8, 0xff, 0xfe])); // EOS
  return Buffer.concat([page0, page1]);
}

/** Builds a minimal MP4/M4A buffer with ftyp + moov/mvhd (and optional trak/mdia/mdhd). */
function makeMp4Fixture(mvhdDurationSec: number, trackDurationSec?: number): Buffer {
  function box(type: string, payload: Buffer): Buffer {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(out.length, 0);
    out.write(type, 4, 'ascii');
    payload.copy(out, 8);
    return out;
  }

  const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A isom', 'latin1'));
  const mvhdPayload = Buffer.alloc(24);
  mvhdPayload[0] = 0; // version 0
  mvhdPayload.writeUInt32BE(1000, 12); // timescale = 1000
  mvhdPayload.writeUInt32BE(Math.round(mvhdDurationSec * 1000), 16);
  const moovChildren: Buffer[] = [box('mvhd', mvhdPayload)];

  if (trackDurationSec !== undefined) {
    const mdhdPayload = Buffer.alloc(24);
    mdhdPayload[0] = 0; // version 0
    mdhdPayload.writeUInt32BE(48000, 12); // timescale = 48000
    mdhdPayload.writeUInt32BE(Math.round(trackDurationSec * 48000), 16);
    moovChildren.push(box('trak', box('mdia', box('mdhd', mdhdPayload))));
  }

  const moov = box('moov', Buffer.concat(moovChildren));
  return Buffer.concat([ftyp, moov]);
}

/** Builds a minimal WebM (EBML) buffer with Segment -> Info -> TimestampScale + optional Duration. */
function makeWebmFixture(durationSec?: number, timestampScaleNs = 1_000_000): Buffer {
  function vintSize(n: number): Buffer {
    if (n < 0x7f) return Buffer.from([0x80 | n]);
    return Buffer.from([0x40 | ((n >> 8) & 0x3f), n & 0xff]);
  }
  function el(idBytes: number[], payload: Buffer): Buffer {
    return Buffer.concat([Buffer.from(idBytes), vintSize(payload.length), payload]);
  }

  const ebmlHeader = el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], Buffer.from('webm', 'ascii')));

  const tsBuf = Buffer.alloc(4);
  tsBuf.writeUInt32BE(timestampScaleNs, 0);
  const infoChildren: Buffer[] = [el([0x2a, 0xd7, 0xb1], tsBuf)];

  if (durationSec !== undefined) {
    const durBuf = Buffer.alloc(8);
    durBuf.writeDoubleBE((durationSec * 1e9) / timestampScaleNs, 0);
    infoChildren.push(el([0x44, 0x89], durBuf));
  }

  const info = el([0x15, 0x49, 0xa9, 0x66], Buffer.concat(infoChildren));
  const segment = el([0x18, 0x53, 0x80, 0x67], info);
  return Buffer.concat([ebmlHeader, segment]);
}

test('parseMp3Duration walks real MPEG frames and skips ID3v2 tags', () => {
  const frames = 200; // 200 * 1152 / 44100 ≈ 5.2245s
  const expected = (frames * 1152) / 44100;
  const buf = makeMp3Fixture(frames, true);
  const sec = parseMp3Duration(buf);
  assert.ok(sec !== null);
  assert.ok(Math.abs(sec - expected) < 0.01, `expected ~${expected}, got ${sec}`);
});

test('parseOggDuration measures 40-minute low-bitrate Opus accurately (blocks SEC-005 bypass)', () => {
  // Tiny fixture (~100 bytes) whose Ogg granule says 2400 seconds (40 minutes)
  const buf = makeOggOpusFixture(2400);
  const sec = parseOggDuration(buf);
  assert.ok(sec !== null);
  assert.ok(Math.abs(sec - 2400) < 0.01, `expected ~2400, got ${sec}`);

  // Enforcing maxTranscribeSec on measured duration must reject even if declaredSec=1
  assert.throws(
    () => quoteTranscribe(DEFAULT_PRICING, Math.max(sec, 1), 0),
    (err: unknown) => err instanceof PricingError && err.code === 'AUDIO_TOO_LONG',
  );
});

test('parseMp4Duration reads mvhd and takes max with track mdhd (prevents forged short mvhd)', () => {
  const normal = makeMp4Fixture(120);
  assert.equal(parseMp4Duration(normal), 120);

  const forged = makeMp4Fixture(5, 450);
  assert.equal(parseMp4Duration(forged), 450);
});

test('parseWebmDuration reads Info Duration and returns null when Duration is omitted (streaming WebM)', () => {
  const withDur = makeWebmFixture(95.5);
  const sec = parseWebmDuration(withDur);
  assert.ok(sec !== null && Math.abs(sec - 95.5) < 0.01);

  const streaming = makeWebmFixture(undefined);
  assert.equal(parseWebmDuration(streaming), null);
});

test('measureAudioDuration sniffs real container even when client lies about mimeType', async () => {
  // Client sends Ogg/Opus 300s claiming audio/webm
  const oggBuf = makeOggOpusFixture(300);
  const res = await measureAudioDuration(oggBuf, 'audio/webm');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.source, 'ogg');
    assert.ok(Math.abs(res.durationSec - 300) < 0.01);
  }
});

test('measureAudioDuration validates WAV strictly via inspectWavForBilling', async () => {
  const wav = pcm16ToWav(Buffer.alloc(24000 * 2 * 4), 24000, 1, 16); // 4 seconds
  const ok = await measureAudioDuration(wav, 'audio/wav');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.source, 'wav');
    assert.equal(ok.durationSec, 4);
  }

  const badWav = Buffer.from('not a wav file');
  const bad = await measureAudioDuration(badWav, 'audio/wav');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, 'INVALID_WAV');
});

test('measureAudioDuration falls back to Gemini countTokens (32 tokens/sec) for streaming WebM', async () => {
  const streamingWebm = makeWebmFixture(undefined);
  let called = 0;
  const res = await measureAudioDuration(streamingWebm, 'audio/webm', {
    countAudioTokens: async () => {
      called += 1;
      return 32 * 90; // 90 seconds
    },
  });
  assert.equal(called, 1);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.source, 'gemini_tokens');
    assert.equal(res.durationSec, 90);
  }
  assert.equal(AUDIO_TOKENS_PER_SEC, 32);
});

test('measureAudioDuration rejects with error instead of guessing low when duration cannot be determined', async () => {
  const garbage = Buffer.from('random unknown audio bytes');
  const res1 = await measureAudioDuration(garbage, 'audio/ogg');
  assert.equal(res1.ok, false);
  if (!res1.ok) assert.equal(res1.code, 'UNREADABLE_AUDIO_DURATION');

  const res2 = await measureAudioDuration(garbage, 'audio/ogg', {
    countAudioTokens: async () => {
      throw new Error('upstream unavailable');
    },
  });
  assert.equal(res2.ok, false);
  if (!res2.ok) assert.equal(res2.code, 'UNREADABLE_AUDIO_DURATION');
});
