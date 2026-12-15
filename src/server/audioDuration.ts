/**
 * Server-side audio duration measurement for transcription billing (SEC-005).
 *
 * Never trusts client-declared duration or a low-bitrate byte heuristic:
 * 1. WAV: strict header + real PCM byte validation via `inspectWavForBilling`.
 * 2. Non-WAV containers (MP3, OGG/Opus/Vorbis, MP4/M4A, WebM/Matroska):
 *    sniffs magic bytes first (ignoring spoofed MIME types) and parses real
 *    container timing metadata / MPEG frames / WebM Cluster+Block timecodes.
 * 3. Fallback #1: Gemini `countTokens` on the audio at 32 audio tokens/sec.
 * 4. Fallback #2 (conservative upper bound so core mic transcription never breaks
 *    if countTokens fails): `bytes / 1000` (≈ 8 kbps), clamped to `maxTranscribeSec`
 *    unless `bytes / 4000` also exceeds `maxTranscribeSec` (in which case AUDIO_TOO_LONG).
 */
import { inspectWavForBilling, isWavBuffer } from './wavUtils.ts';

/** Gemini bills audio input at 32 tokens per second (matches shared/pricing.ts). */
export const AUDIO_TOKENS_PER_SEC = 32;
/** Pessimistic lower-bound bitrate (8 kbps = 1,000 bytes/sec) for upper-bound fallback billing. */
export const PESSIMISTIC_AUDIO_BYTES_PER_SEC = 1000;
/** Typical speech bitrate baseline (32 kbps = 4,000 bytes/sec) used to avoid false AUDIO_TOO_LONG rejects. */
export const NORMAL_AUDIO_BYTES_PER_SEC = 4000;
/** Final frame allowance added to the last WebM block timecode when Info.Duration is omitted. */
export const WEBM_FINAL_FRAME_SEC = 0.02;

export type AudioDurationSource = 'wav' | 'mp3' | 'ogg' | 'mp4' | 'webm' | 'gemini_tokens' | 'byte_estimate';

export type AudioDurationResult =
  | { ok: true; durationSec: number; source: AudioDurationSource; fallbackEstimate?: boolean }
  | { ok: false; code: 'INVALID_WAV' | 'UNREADABLE_AUDIO_DURATION'; error: string };

// ---------------------------------------------------------------- MP3 (frame walk)

const MP3_BITRATES = {
  v1l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
  v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
  v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  v2l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
  v2l23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
} as const;

const MP3_SAMPLE_RATES: Record<number, readonly number[]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};

function parseMpegFrameHeader(buf: Buffer, offset: number): { frameSize: number; durationSec: number } | null {
  if (offset + 4 > buf.length) return null;
  const b0 = buf[offset];
  const b1 = buf[offset + 1];
  const b2 = buf[offset + 2];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03; // 0=2.5, 1=reserved, 2=2, 3=1
  const layerBits = (b1 >> 1) & 0x03; // 0=reserved, 1=L3, 2=L2, 3=L1
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;

  if (versionBits === 1 || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
    return null;
  }

  const sampleRate = MP3_SAMPLE_RATES[versionBits]?.[sampleRateIdx];
  if (!sampleRate) return null;

  const isMpeg1 = versionBits === 3;
  let bitrateKbps = 0;
  if (isMpeg1) {
    bitrateKbps =
      layerBits === 3
        ? MP3_BITRATES.v1l1[bitrateIdx]
        : layerBits === 2
          ? MP3_BITRATES.v1l2[bitrateIdx]
          : MP3_BITRATES.v1l3[bitrateIdx];
  } else {
    bitrateKbps = layerBits === 3 ? MP3_BITRATES.v2l1[bitrateIdx] : MP3_BITRATES.v2l23[bitrateIdx];
  }
  if (!bitrateKbps) return null;

  const samplesPerFrame = layerBits === 3 ? 384 : layerBits === 2 ? 1152 : isMpeg1 ? 1152 : 576;
  const frameSize =
    layerBits === 3
      ? Math.floor(((12 * bitrateKbps * 1000) / sampleRate + padding) * 4)
      : Math.floor(((samplesPerFrame / 8) * bitrateKbps * 1000) / sampleRate) + padding;

  if (frameSize < 4 || offset + frameSize > buf.length) return null;
  return { frameSize, durationSec: samplesPerFrame / sampleRate };
}

function skipId3v2(buf: Buffer): number {
  let offset = 0;
  while (offset + 10 <= buf.length && buf.toString('ascii', offset, offset + 3) === 'ID3') {
    const flags = buf[offset + 5];
    const size =
      ((buf[offset + 6] & 0x7f) << 21) |
      ((buf[offset + 7] & 0x7f) << 14) |
      ((buf[offset + 8] & 0x7f) << 7) |
      (buf[offset + 9] & 0x7f);
    const footer = (flags & 0x10) !== 0 ? 10 : 0;
    const next = offset + 10 + size + footer;
    if (next <= offset || next > buf.length) return buf.length;
    offset = next;
  }
  return offset;
}

/** Walks real MPEG audio frames without trusting Xing/VBRI duration headers. */
export function parseMp3Duration(buf: Buffer): number | null {
  if (buf.length < 4) return null;
  let offset = skipId3v2(buf);

  // Locate first valid frame within first 4 KB after ID3v2
  const searchEnd = Math.min(buf.length - 4, offset + 4096);
  let foundStart = -1;
  for (let i = offset; i <= searchEnd; i += 1) {
    const first = parseMpegFrameHeader(buf, i);
    if (!first) continue;
    const nextOffset = i + first.frameSize;
    // Confirm either a second valid frame follows, or EOF / ID3v1 TAG immediately follows
    if (
      nextOffset === buf.length ||
      (nextOffset + 3 <= buf.length && buf.toString('ascii', nextOffset, nextOffset + 3) === 'TAG') ||
      parseMpegFrameHeader(buf, nextOffset) !== null
    ) {
      foundStart = i;
      break;
    }
  }
  if (foundStart < 0) return null;

  offset = foundStart;
  let totalSec = 0;
  let frames = 0;
  const MAX_FRAMES = 500_000;

  while (offset + 4 <= buf.length && frames < MAX_FRAMES) {
    if (buf.toString('ascii', offset, offset + 3) === 'TAG') break; // ID3v1 trailer
    const frame = parseMpegFrameHeader(buf, offset);
    if (!frame) break;
    totalSec += frame.durationSec;
    offset += frame.frameSize;
    frames += 1;
  }

  return frames > 0 && Number.isFinite(totalSec) && totalSec > 0 ? totalSec : null;
}

// ---------------------------------------------------------------- OGG (Opus / Vorbis)

/** Walks Ogg pages and computes duration from the final granule position and codec sample rate. */
export function parseOggDuration(buf: Buffer): number | null {
  if (buf.length < 27 || buf.toString('ascii', 0, 4) !== 'OggS') return null;

  let offset = 0;
  let streamSerial: number | null = null;
  let sampleRate = 0;
  let preSkip = 0;
  let maxGranule = -1n;
  const MAX_PAGES = 200_000;

  for (let pages = 0; offset + 27 <= buf.length && pages < MAX_PAGES; pages += 1) {
    if (buf.toString('ascii', offset, offset + 4) !== 'OggS') break;
    if (buf[offset + 4] !== 0) return null; // unsupported Ogg stream version

    const headerType = buf[offset + 5];
    const granule = buf.readBigInt64LE(offset + 6);
    const serial = buf.readUInt32LE(offset + 14);
    const segmentCount = buf[offset + 26];
    const tableStart = offset + 27;
    const payloadStart = tableStart + segmentCount;
    if (payloadStart > buf.length) break;

    let payloadLen = 0;
    for (let i = 0; i < segmentCount; i += 1) {
      payloadLen += buf[tableStart + i];
    }
    const pageEnd = payloadStart + payloadLen;
    if (pageEnd > buf.length) break;

    if (streamSerial === null) {
      streamSerial = serial;
    }

    if (serial === streamSerial) {
      if ((headerType & 0x02) !== 0 && sampleRate === 0) {
        const payload = buf.subarray(payloadStart, pageEnd);
        if (payload.length >= 12 && payload.toString('ascii', 0, 8) === 'OpusHead') {
          sampleRate = 48000; // RFC 7845: Opus granule is always 48 kHz
          preSkip = payload.readUInt16LE(10);
        } else if (payload.length >= 16 && payload[0] === 0x01 && payload.toString('ascii', 1, 7) === 'vorbis') {
          sampleRate = payload.readUInt32LE(12);
          preSkip = 0;
        }
      }
      if (granule >= 0n && granule > maxGranule) {
        maxGranule = granule;
      }
    }

    offset = pageEnd;
  }

  if (sampleRate <= 0 || maxGranule <= BigInt(preSkip)) return null;
  const durationSec = Number(maxGranule - BigInt(preSkip)) / sampleRate;
  return Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null;
}

// ---------------------------------------------------------------- MP4 / M4A (ISO BMFF)

function readIsoBoxHeader(buf: Buffer, offset: number, end: number): { type: string; dataStart: number; boxEnd: number } | null {
  if (offset + 8 > end) return null;
  const size32 = buf.readUInt32BE(offset);
  const type = buf.toString('ascii', offset + 4, offset + 8);
  if (size32 === 0) {
    return { type, dataStart: offset + 8, boxEnd: end };
  }
  if (size32 === 1) {
    if (offset + 16 > end) return null;
    const size64 = Number(buf.readBigUInt64BE(offset + 8));
    if (!Number.isFinite(size64) || size64 < 16) return null;
    return { type, dataStart: offset + 16, boxEnd: Math.min(offset + size64, end) };
  }
  if (size32 < 8) return null;
  return { type, dataStart: offset + 8, boxEnd: Math.min(offset + size32, end) };
}

function parseFullBoxDuration(buf: Buffer, start: number, end: number): number | null {
  if (start + 4 > end) return null;
  const version = buf[start];
  if (version === 0) {
    if (start + 20 > end) return null;
    const timescale = buf.readUInt32BE(start + 12);
    const duration = buf.readUInt32BE(start + 16);
    if (timescale === 0 || duration === 0 || duration === 0xffffffff) return null;
    return duration / timescale;
  }
  if (version === 1) {
    if (start + 32 > end) return null;
    const timescale = buf.readUInt32BE(start + 20);
    const duration = Number(buf.readBigUInt64BE(start + 24));
    if (timescale === 0 || !Number.isFinite(duration) || duration <= 0) return null;
    return duration / timescale;
  }
  return null;
}

function collectMp4Durations(buf: Buffer, start: number, end: number, depth: number, out: number[]): void {
  if (depth > 6) return;
  let offset = start;
  while (offset + 8 <= end) {
    const box = readIsoBoxHeader(buf, offset, end);
    if (!box || box.boxEnd <= offset) break;

    if (box.type === 'mvhd' || box.type === 'mdhd') {
      const sec = parseFullBoxDuration(buf, box.dataStart, box.boxEnd);
      if (sec !== null && sec > 0) out.push(sec);
    } else if (box.type === 'moov' || box.type === 'trak' || box.type === 'mdia') {
      collectMp4Durations(buf, box.dataStart, box.boxEnd, depth + 1, out);
    }
    offset = box.boxEnd;
  }
}

/** Parses MP4/M4A `moov/mvhd` and `trak/mdia/mdhd`, returning the maximum duration found. */
export function parseMp4Duration(buf: Buffer): number | null {
  if (buf.length < 16) return null;
  // Require at least one recognizable top-level MP4 box (`ftyp` or `moov`)
  let hasMp4TopBox = false;
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const box = readIsoBoxHeader(buf, offset, buf.length);
    if (!box || box.boxEnd <= offset) break;
    if (box.type === 'ftyp' || box.type === 'moov') hasMp4TopBox = true;
    offset = box.boxEnd;
  }
  if (!hasMp4TopBox) return null;

  const durations: number[] = [];
  collectMp4Durations(buf, 0, buf.length, 0, durations);
  if (durations.length === 0) return null;
  const maxSec = Math.max(...durations);
  return Number.isFinite(maxSec) && maxSec > 0 ? maxSec : null;
}

// ---------------------------------------------------------------- WebM / Matroska (EBML)

function readEbmlId(buf: Buffer, offset: number, end: number): { id: number; length: number } | null {
  if (offset >= end) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 4 || offset + len > end) return null;
  let id = 0;
  for (let i = 0; i < len; i += 1) {
    id = id * 256 + buf[offset + i];
  }
  return { id, length: len };
}

function readEbmlSize(buf: Buffer, offset: number, end: number): { size: number; unknown: boolean; length: number } | null {
  if (offset >= end) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let mask = 0x80;
  let len = 1;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || offset + len > end) return null;

  let value = first & ~mask;
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i += 1) {
    const b = buf[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { size: value, unknown: allOnes, length: len };
}

function readUintBE(buf: Buffer, start: number, len: number): number | null {
  if (len <= 0 || len > 8 || start + len > buf.length) return null;
  let v = 0;
  for (let i = 0; i < len; i += 1) {
    v = v * 256 + buf[start + i];
  }
  return Number.isFinite(v) ? v : null;
}

function readFloatBE(buf: Buffer, start: number, len: number): number | null {
  if (len === 4 && start + 4 <= buf.length) return buf.readFloatBE(start);
  if (len === 8 && start + 8 <= buf.length) return buf.readDoubleBE(start);
  return null;
}

const SEGMENT_TOP_LEVEL_IDS = new Set([
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0x1f43b675, // Cluster
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
]);

function readBlockRelativeTimecode(buf: Buffer, start: number, end: number): number | null {
  // SimpleBlock / Block header: TrackNumber (VINT, 1-8 bytes) + int16BE relative timecode
  const trackVint = readEbmlSize(buf, start, end);
  if (!trackVint) return null;
  const tcOffset = start + trackVint.length;
  if (tcOffset + 2 > end) return null;
  return buf.readInt16BE(tcOffset);
}

/**
 * Parses WebM/Matroska EBML duration from `Segment -> Info -> (TimestampScale, Duration)`
 * and/or by walking `Cluster -> Timestamp` + `SimpleBlock`/`BlockGroup->Block` relative timecodes
 * (needed for Chrome MediaRecorder streaming WebM that omits `Info.Duration`).
 * Bounded against excessive elements/depth and never throws (returns null on malformed data).
 */
export function parseWebmDuration(buf: Buffer): number | null {
  try {
    if (buf.length < 12) return null;
    if (buf[0] !== 0x1a || buf[1] !== 0x45 || buf[2] !== 0xdf || buf[3] !== 0xa3) return null;

    let offset = 0;
    let timestampScaleNs = 1_000_000;
    let infoDurationUnits: number | null = null;
    let maxBlockTimestampUnits: number | null = null;
    let scanned = 0;
    const MAX_ELEMENTS = 100_000;

    while (offset < buf.length && scanned < MAX_ELEMENTS) {
      const idRes = readEbmlId(buf, offset, buf.length);
      if (!idRes) break;
      const sizeRes = readEbmlSize(buf, offset + idRes.length, buf.length);
      if (!sizeRes) break;
      const dataStart = offset + idRes.length + sizeRes.length;
      const dataEnd = sizeRes.unknown ? buf.length : Math.min(dataStart + sizeRes.size, buf.length);
      scanned += 1;

      if (idRes.id === 0x18538067) {
        // Segment: walk top-level children
        let segOff = dataStart;
        while (segOff < dataEnd && scanned < MAX_ELEMENTS) {
          const cid = readEbmlId(buf, segOff, dataEnd);
          if (!cid) break;
          const csize = readEbmlSize(buf, segOff + cid.length, dataEnd);
          if (!csize) break;
          const cStart = segOff + cid.length + csize.length;
          const cEnd = csize.unknown ? dataEnd : Math.min(cStart + csize.size, dataEnd);
          scanned += 1;

          if (cid.id === 0x1549a966) {
            // Info
            let infoOff = cStart;
            while (infoOff < cEnd && scanned < MAX_ELEMENTS) {
              const iid = readEbmlId(buf, infoOff, cEnd);
              if (!iid) break;
              if (csize.unknown && SEGMENT_TOP_LEVEL_IDS.has(iid.id)) break;
              const isize = readEbmlSize(buf, infoOff + iid.length, cEnd);
              if (!isize) break;
              const iStart = infoOff + iid.length + isize.length;
              const iEnd = isize.unknown ? cEnd : Math.min(iStart + isize.size, cEnd);
              scanned += 1;

              if (iid.id === 0x2ad7b1) {
                const scale = readUintBE(buf, iStart, iEnd - iStart);
                if (scale && scale > 0) timestampScaleNs = scale;
              } else if (iid.id === 0x4489) {
                const dur = readFloatBE(buf, iStart, iEnd - iStart);
                if (dur !== null && Number.isFinite(dur) && dur > 0) infoDurationUnits = dur;
              }
              if (iEnd <= infoOff) break;
              infoOff = iEnd;
            }
            segOff = csize.unknown ? infoOff : cEnd;
            continue;
          }

          if (cid.id === 0x1f43b675) {
            // Cluster: walk Timestamp (0xE7), SimpleBlock (0xA3), and BlockGroup (0xA0) -> Block (0xA1)
            let clOff = cStart;
            let clusterTs = 0;
            let sawClusterTs = false;
            while (clOff < cEnd && scanned < MAX_ELEMENTS) {
              const clid = readEbmlId(buf, clOff, cEnd);
              if (!clid) break;
              // If this Cluster has unknown size, stop when the next Segment-level element begins
              if (csize.unknown && SEGMENT_TOP_LEVEL_IDS.has(clid.id)) break;
              const clsize = readEbmlSize(buf, clOff + clid.length, cEnd);
              if (!clsize) break;
              const clStart = clOff + clid.length + clsize.length;
              const clEnd = clsize.unknown ? cEnd : Math.min(clStart + clsize.size, cEnd);
              scanned += 1;

              if (clid.id === 0xe7) {
                const ts = readUintBE(buf, clStart, clEnd - clStart);
                if (ts !== null) {
                  clusterTs = ts;
                  sawClusterTs = true;
                  if (maxBlockTimestampUnits === null || ts > maxBlockTimestampUnits) {
                    maxBlockTimestampUnits = ts;
                  }
                }
              } else if (clid.id === 0xa3) {
                // SimpleBlock
                const rel = readBlockRelativeTimecode(buf, clStart, clEnd);
                if (rel !== null) {
                  const absTs = Math.max(0, clusterTs + rel);
                  if (maxBlockTimestampUnits === null || absTs > maxBlockTimestampUnits) {
                    maxBlockTimestampUnits = absTs;
                  }
                }
              } else if (clid.id === 0xa0) {
                // BlockGroup (bounded child scan, max depth +1)
                let bgOff = clStart;
                let bgSteps = 0;
                while (bgOff < clEnd && bgSteps < 16 && scanned < MAX_ELEMENTS) {
                  const bgid = readEbmlId(buf, bgOff, clEnd);
                  if (!bgid) break;
                  const bgsize = readEbmlSize(buf, bgOff + bgid.length, clEnd);
                  if (!bgsize) break;
                  const bgStart = bgOff + bgid.length + bgsize.length;
                  const bgEnd = bgsize.unknown ? clEnd : Math.min(bgStart + bgsize.size, clEnd);
                  scanned += 1;
                  bgSteps += 1;

                  if (bgid.id === 0xa1) {
                    // Block
                    const rel = readBlockRelativeTimecode(buf, bgStart, bgEnd);
                    if (rel !== null) {
                      const absTs = Math.max(0, clusterTs + rel);
                      if (maxBlockTimestampUnits === null || absTs > maxBlockTimestampUnits) {
                        maxBlockTimestampUnits = absTs;
                      }
                    }
                  }
                  if (bgEnd <= bgOff) break;
                  bgOff = bgEnd;
                }
              }

              if (clEnd <= clOff) break;
              clOff = clEnd;
            }
            if (sawClusterTs && (maxBlockTimestampUnits === null || clusterTs > maxBlockTimestampUnits)) {
              maxBlockTimestampUnits = clusterTs;
            }
            segOff = csize.unknown ? clOff : cEnd;
            continue;
          }

          if (cEnd <= segOff) break;
          segOff = cEnd;
        }
        break;
      }

      if (dataEnd <= offset) break;
      offset = dataEnd;
    }

    const infoSec = infoDurationUnits !== null ? (infoDurationUnits * timestampScaleNs) / 1e9 : 0;
    const derivedSec =
      maxBlockTimestampUnits !== null
        ? (maxBlockTimestampUnits * timestampScaleNs) / 1e9 + WEBM_FINAL_FRAME_SEC
        : 0;
    const durationSec = Math.max(infoSec, derivedSec);
    return Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Unified measurement

function sniffContainer(buf: Buffer): 'wav' | 'ogg' | 'mp4' | 'webm' | 'mp3' | null {
  if (isWavBuffer(buf)) return 'wav';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (buf.length >= 4 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
  return null;
}

function parseByKind(buf: Buffer, kind: 'ogg' | 'mp4' | 'webm' | 'mp3'): number | null {
  switch (kind) {
    case 'ogg':
      return parseOggDuration(buf);
    case 'mp4':
      return parseMp4Duration(buf);
    case 'webm':
      return parseWebmDuration(buf);
    case 'mp3':
      return parseMp3Duration(buf);
  }
}

function kindFromMime(mime: string): 'wav' | 'ogg' | 'mp4' | 'webm' | 'mp3' | null {
  const m = mime.toLowerCase().split(';')[0].trim();
  if (m === 'audio/wav' || m === 'audio/x-wav' || m === 'audio/wave') return 'wav';
  if (m === 'audio/mpeg' || m === 'audio/mp3') return 'mp3';
  if (m === 'audio/ogg' || m === 'audio/opus' || m === 'application/ogg') return 'ogg';
  if (m === 'audio/mp4' || m === 'audio/m4a' || m === 'audio/x-m4a' || m === 'video/mp4') return 'mp4';
  if (m === 'audio/webm' || m === 'video/webm') return 'webm';
  return null;
}

export async function measureAudioDuration(
  buf: Buffer,
  mimeType: string,
  options?: {
    countAudioTokens?: () => Promise<number | null>;
    /** Max transcription cap (e.g. 600s); used to avoid false AUDIO_TOO_LONG on pessimistic fallback. */
    maxTranscribeSec?: number;
  },
): Promise<AudioDurationResult> {
  const mimeKind = kindFromMime(mimeType);
  const sniffed = sniffContainer(buf);

  // Strict WAV validation when either the client declares WAV or the payload is a RIFF/WAVE container.
  if (mimeKind === 'wav' || sniffed === 'wav') {
    const inspected = inspectWavForBilling(buf);
    if (!inspected.ok) {
      return { ok: false, code: 'INVALID_WAV', error: inspected.error };
    }
    return { ok: true, durationSec: inspected.durationSec, source: 'wav' };
  }

  // Prefer magic-byte sniffed container first so a spoofed MIME type cannot evade parsing.
  const candidates: Array<'ogg' | 'mp4' | 'webm' | 'mp3'> = [];
  if (sniffed) candidates.push(sniffed);
  if (mimeKind && mimeKind !== sniffed) candidates.push(mimeKind);

  for (const kind of candidates) {
    const sec = parseByKind(buf, kind);
    if (sec !== null && Number.isFinite(sec) && sec > 0) {
      return { ok: true, durationSec: sec, source: kind };
    }
  }

  // Fallback #1: Gemini countTokens on the audio (32 audio tokens/sec).
  if (options?.countAudioTokens) {
    try {
      const tokens = await options.countAudioTokens();
      if (typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0) {
        return { ok: true, durationSec: tokens / AUDIO_TOKENS_PER_SEC, source: 'gemini_tokens' };
      }
    } catch {
      // Fall through to conservative upper-bound byte estimate.
    }
  }

  // Fallback #2: Conservative upper-bound estimate (≈8 kbps = 1,000 bytes/sec) so mic
  // transcription never breaks with 400 if countTokens fails, while never under-billing.
  if (buf.length > 0) {
    const pessimisticSec = buf.length / PESSIMISTIC_AUDIO_BYTES_PER_SEC;
    const normalSec = buf.length / NORMAL_AUDIO_BYTES_PER_SEC;
    const capSec = options?.maxTranscribeSec;
    // Reject AUDIO_TOO_LONG only if BOTH pessimistic and normal (bytes/4000) exceed the cap;
    // if only the pessimistic estimate exceeds the cap, bill at the cap length and proceed.
    const durationSec =
      typeof capSec === 'number' && Number.isFinite(capSec) && capSec > 0 && pessimisticSec > capSec && normalSec <= capSec
        ? capSec
        : pessimisticSec;
    return { ok: true, durationSec, source: 'byte_estimate', fallbackEstimate: true };
  }

  return {
    ok: false,
    code: 'UNREADABLE_AUDIO_DURATION',
    error: 'Audio recording is empty.',
  };
}
