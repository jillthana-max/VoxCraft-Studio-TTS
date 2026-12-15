/**
 * Pure WAV & PCM16 audio buffer utilities (24kHz, mono, 16-bit LE default for Gemini TTS).
 */

export const DEFAULT_SAMPLE_RATE = 24000;
export const DEFAULT_CHANNELS = 1;
export const DEFAULT_BITS_PER_SAMPLE = 16;

export interface WavFormatInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcmData: Buffer;
}

export function isWavBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  return (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  );
}

export function pcm16ToWav(
  pcmData: Buffer,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
  bitsPerSample = DEFAULT_BITS_PER_SAMPLE,
): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format = 1
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

export function parseWavBuffer(wavBuffer: Buffer): WavFormatInfo {
  if (!isWavBuffer(wavBuffer)) {
    return {
      sampleRate: DEFAULT_SAMPLE_RATE,
      channels: DEFAULT_CHANNELS,
      bitsPerSample: DEFAULT_BITS_PER_SAMPLE,
      pcmData: wavBuffer,
    };
  }

  let sampleRate = DEFAULT_SAMPLE_RATE;
  let channels = DEFAULT_CHANNELS;
  let bitsPerSample = DEFAULT_BITS_PER_SAMPLE;
  let pcmData = wavBuffer.subarray(Math.min(44, wavBuffer.length));

  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(dataStart + chunkSize, wavBuffer.length);

    if (chunkId === 'fmt ' && chunkSize >= 16 && dataStart + 16 <= wavBuffer.length) {
      channels = wavBuffer.readUInt16LE(dataStart + 2);
      sampleRate = wavBuffer.readUInt32LE(dataStart + 4);
      bitsPerSample = wavBuffer.readUInt16LE(dataStart + 14);
    } else if (chunkId === 'data') {
      pcmData = wavBuffer.subarray(dataStart, dataEnd);
      break;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  return { sampleRate, channels, bitsPerSample, pcmData };
}

export function ensureWavBuffer(
  rawOrWav: Buffer,
  sampleRate = DEFAULT_SAMPLE_RATE,
): Buffer {
  if (isWavBuffer(rawOrWav)) {
    return rawOrWav;
  }
  return pcm16ToWav(rawOrWav, sampleRate, DEFAULT_CHANNELS, DEFAULT_BITS_PER_SAMPLE);
}

export function createSilencePcm(
  durationMs: number,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
  bitsPerSample = DEFAULT_BITS_PER_SAMPLE,
): Buffer {
  const clampedMs = Math.max(0, Math.min(10000, Math.round(durationMs)));
  if (clampedMs === 0) return Buffer.alloc(0);
  const bytesPerSample = (bitsPerSample / 8) * channels;
  const sampleCount = Math.round((sampleRate * clampedMs) / 1000);
  return Buffer.alloc(sampleCount * bytesPerSample);
}

/** Amplitude (of 32767) below which a PCM16 sample counts as silence (≈ -38 dBFS). */
export const SILENCE_THRESHOLD = 400;
/** Silence kept at each trimmed edge so words do not start abruptly. */
export const DEFAULT_KEEP_MS = 60;

/**
 * Cuts leading and trailing silence from 16-bit PCM, keeping `keepMs` at each edge.
 * Gemini clips often start and end with a few hundred ms of silence; stitched
 * segments otherwise add that up into long gaps. An all-silent clip is returned as is.
 */
export function trimSilencePcm(
  pcm: Buffer,
  opts: { sampleRate: number; channels: number; threshold?: number; keepMs?: number },
): Buffer {
  const frameBytes = 2 * Math.max(1, opts.channels);
  const frames = Math.floor(pcm.length / frameBytes);
  const threshold = opts.threshold ?? SILENCE_THRESHOLD;
  const loud = (frame: number): boolean => {
    for (let c = 0; c < frameBytes; c += 2) {
      if (Math.abs(pcm.readInt16LE(frame * frameBytes + c)) > threshold) return true;
    }
    return false;
  };
  let first = 0;
  while (first < frames && !loud(first)) first++;
  if (first >= frames) return pcm;
  let last = frames - 1;
  while (last > first && !loud(last)) last--;
  const keep = Math.round((opts.sampleRate * (opts.keepMs ?? DEFAULT_KEEP_MS)) / 1000);
  const start = Math.max(0, first - keep);
  const end = Math.min(frames, last + 1 + keep);
  return pcm.subarray(start * frameBytes, end * frameBytes);
}

export interface TimeRange {
  startSec: number;
  endSec: number;
}

export interface StitchedSegmentTime extends TimeRange {
  /** Quiet gaps inside this clip, in final-audio seconds; subtitles snap line breaks to them. */
  silences?: TimeRange[];
}

/** Amplitude for a gap between words (≈ -35 dBFS); a little above SILENCE_THRESHOLD to catch breaths. */
export const GAP_THRESHOLD = 583;
export const MIN_GAP_MS = 150;
const MAX_GAPS_PER_CLIP = 200;

/**
 * Quiet gaps of at least `minMs` in 16-bit PCM, measured in 10 ms frames (a frame is
 * quiet when no sample in it exceeds the threshold). Times are relative to the buffer.
 */
export function detectSilences(
  pcm: Buffer,
  opts: { sampleRate: number; channels: number; threshold?: number; minMs?: number },
): TimeRange[] {
  const frameBytes = 2 * Math.max(1, opts.channels);
  const totalFrames = Math.floor(pcm.length / frameBytes);
  const win = Math.max(1, Math.round(opts.sampleRate / 100));
  const threshold = opts.threshold ?? GAP_THRESHOLD;
  const minSec = (opts.minMs ?? MIN_GAP_MS) / 1000;
  const out: TimeRange[] = [];
  let quietStart = -1;
  const close = (endFrame: number) => {
    if (quietStart < 0) return;
    const startSec = quietStart / opts.sampleRate;
    const endSec = endFrame / opts.sampleRate;
    if (endSec - startSec >= minSec - 1e-9 && out.length < MAX_GAPS_PER_CLIP) {
      out.push({ startSec: sec2(startSec), endSec: sec2(endSec) });
    }
    quietStart = -1;
  };
  for (let f = 0; f < totalFrames; f += win) {
    const end = Math.min(totalFrames, f + win);
    let loud = false;
    for (let i = f * frameBytes; i < end * frameBytes && !loud; i += 2) {
      if (Math.abs(pcm.readInt16LE(i)) > threshold) loud = true;
    }
    if (loud) close(f);
    else if (quietStart < 0) quietStart = f;
  }
  close(totalFrames);
  return out;
}

const sec2 = (v: number) => Number(v.toFixed(2));

export function stitchWavClips(
  clips: Array<{ wav: Buffer; pauseAfterMs?: number }>,
  opts: { trimSilence?: boolean; keepMs?: number } = {},
): { wav: Buffer; durationSec: number; segments: StitchedSegmentTime[] } {
  if (clips.length === 0) {
    const emptyWav = pcm16ToWav(Buffer.alloc(0));
    return { wav: emptyWav, durationSec: 0, segments: [] };
  }

  const firstInfo = parseWavBuffer(clips[0].wav);
  const sampleRate = firstInfo.sampleRate || DEFAULT_SAMPLE_RATE;
  const channels = firstInfo.channels || DEFAULT_CHANNELS;
  const bitsPerSample = firstInfo.bitsPerSample || DEFAULT_BITS_PER_SAMPLE;
  const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);

  const pcmParts: Buffer[] = [];
  const segments: StitchedSegmentTime[] = [];
  let offsetBytes = 0;
  clips.forEach((clip, idx) => {
    const info = parseWavBuffer(clip.wav);
    const pcm = opts.trimSilence && bitsPerSample === 16
      ? trimSilencePcm(info.pcmData, { sampleRate, channels, keepMs: opts.keepMs })
      : info.pcmData;
    pcmParts.push(pcm);
    const clipStart = offsetBytes / bytesPerSec;
    const silences = bitsPerSample === 16
      ? detectSilences(pcm, { sampleRate, channels }).map((g) => ({
          startSec: sec2(clipStart + g.startSec),
          endSec: sec2(clipStart + g.endSec),
        }))
      : [];
    segments.push({
      startSec: sec2(clipStart),
      endSec: sec2((offsetBytes + pcm.length) / bytesPerSec),
      ...(silences.length ? { silences } : {}),
    });
    offsetBytes += pcm.length;
    const pauseMs = clip.pauseAfterMs ?? 0;
    if (pauseMs > 0 && idx < clips.length - 1) {
      const silence = createSilencePcm(pauseMs, sampleRate, channels, bitsPerSample);
      pcmParts.push(silence);
      offsetBytes += silence.length;
    }
  });

  const combinedPcm = Buffer.concat(pcmParts);
  const wav = pcm16ToWav(combinedPcm, sampleRate, channels, bitsPerSample);
  const durationSec = bytesPerSec > 0 ? sec2(combinedPcm.length / bytesPerSec) : 0;

  return { wav, durationSec, segments };
}

export function getWavDurationSeconds(wavBuffer: Buffer): number {
  const info = parseWavBuffer(wavBuffer);
  const bytesPerSec = info.sampleRate * info.channels * (info.bitsPerSample / 8);
  if (bytesPerSec <= 0) return 0;
  return Number((info.pcmData.length / bytesPerSec).toFixed(2));
}

export type WavBillingInspection =
  | {
      ok: true;
      sampleRate: number;
      channels: number;
      bitsPerSample: number;
      dataBytes: number;
      durationSec: number;
    }
  | { ok: false; error: string };

const ALLOWED_WAV_BITS = new Set([8, 16, 24, 32]);

/**
 * Strictly validates a PCM WAV buffer for transcription billing (BL-068):
 * - Checks RIFF/WAVE header, PCM format (1), channel count (1–2), sample rate (8–48 kHz),
 *   bits per sample (8/16/24/32), and header byteRate/blockAlign consistency.
 * - Uses the actual byte count after the `data` chunk header so an under-declared `data`
 *   chunk size cannot under-bill real audio appended after it, and rejects truncated/empty WAVs.
 */
export function inspectWavForBilling(wavBuffer: Buffer): WavBillingInspection {
  if (!isWavBuffer(wavBuffer) || wavBuffer.length < 44) {
    return { ok: false, error: 'Malformed WAV file: missing RIFF/WAVE header.' };
  }

  let fmt: {
    audioFormat: number;
    channels: number;
    sampleRate: number;
    byteRate: number;
    blockAlign: number;
    bitsPerSample: number;
  } | null = null;
  let dataChunk: { declaredSize: number; actualBytesAfterData: number } | null = null;

  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || dataStart + 16 > wavBuffer.length) {
        return { ok: false, error: 'Malformed WAV file: truncated fmt chunk.' };
      }
      fmt = {
        audioFormat: wavBuffer.readUInt16LE(dataStart),
        channels: wavBuffer.readUInt16LE(dataStart + 2),
        sampleRate: wavBuffer.readUInt32LE(dataStart + 4),
        byteRate: wavBuffer.readUInt32LE(dataStart + 8),
        blockAlign: wavBuffer.readUInt16LE(dataStart + 12),
        bitsPerSample: wavBuffer.readUInt16LE(dataStart + 14),
      };
    } else if (chunkId === 'data') {
      dataChunk = {
        declaredSize: chunkSize,
        actualBytesAfterData: wavBuffer.length - dataStart,
      };
      break;
    }

    const nextOffset = dataStart + chunkSize + (chunkSize % 2);
    if (nextOffset <= offset) {
      return { ok: false, error: 'Malformed WAV file: invalid chunk size.' };
    }
    offset = nextOffset;
  }

  if (!fmt) {
    return { ok: false, error: 'Malformed WAV file: missing fmt chunk.' };
  }
  if (!dataChunk) {
    return { ok: false, error: 'Malformed WAV file: missing data chunk.' };
  }
  if (fmt.audioFormat !== 1) {
    return { ok: false, error: 'Unsupported WAV format: only uncompressed PCM (format 1) is accepted.' };
  }
  if (fmt.channels < 1 || fmt.channels > 2) {
    return { ok: false, error: 'Unsupported WAV channel count: only mono (1) or stereo (2) is accepted.' };
  }
  if (fmt.sampleRate < 8000 || fmt.sampleRate > 48000) {
    return { ok: false, error: 'Unsupported WAV sample rate: must be between 8,000 and 48,000 Hz.' };
  }
  if (!ALLOWED_WAV_BITS.has(fmt.bitsPerSample)) {
    return { ok: false, error: 'Unsupported WAV bit depth: must be 8, 16, 24, or 32 bits.' };
  }

  const expectedBlockAlign = fmt.channels * (fmt.bitsPerSample / 8);
  const expectedByteRate = fmt.sampleRate * expectedBlockAlign;
  if (fmt.blockAlign !== expectedBlockAlign || fmt.byteRate !== expectedByteRate) {
    return { ok: false, error: 'Malformed WAV file: header byte rate or block align does not match format.' };
  }
  if (dataChunk.actualBytesAfterData <= 0) {
    return { ok: false, error: 'Malformed WAV file: audio data is empty.' };
  }
  if (dataChunk.declaredSize > dataChunk.actualBytesAfterData) {
    return { ok: false, error: 'Malformed WAV file: data chunk is truncated.' };
  }

  // Always bill using the actual bytes present after the `data` chunk header so an
  // under-declared data chunk size cannot reduce billed duration below real audio length.
  const dataBytes = dataChunk.actualBytesAfterData;
  const durationSec = dataBytes / expectedByteRate;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: false, error: 'Malformed WAV file: invalid audio duration.' };
  }

  return {
    ok: true,
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    dataBytes,
    durationSec,
  };
}
