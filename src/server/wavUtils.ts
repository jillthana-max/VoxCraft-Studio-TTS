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

export function stitchWavClips(
  clips: Array<{ wav: Buffer; pauseAfterMs?: number }>,
): { wav: Buffer; durationSec: number } {
  if (clips.length === 0) {
    const emptyWav = pcm16ToWav(Buffer.alloc(0));
    return { wav: emptyWav, durationSec: 0 };
  }

  const firstInfo = parseWavBuffer(clips[0].wav);
  const sampleRate = firstInfo.sampleRate || DEFAULT_SAMPLE_RATE;
  const channels = firstInfo.channels || DEFAULT_CHANNELS;
  const bitsPerSample = firstInfo.bitsPerSample || DEFAULT_BITS_PER_SAMPLE;

  const pcmParts: Buffer[] = [];
  clips.forEach((clip, idx) => {
    const info = parseWavBuffer(clip.wav);
    pcmParts.push(info.pcmData);
    const pauseMs = clip.pauseAfterMs ?? 0;
    if (pauseMs > 0 && idx < clips.length - 1) {
      pcmParts.push(createSilencePcm(pauseMs, sampleRate, channels, bitsPerSample));
    }
  });

  const combinedPcm = Buffer.concat(pcmParts);
  const wav = pcm16ToWav(combinedPcm, sampleRate, channels, bitsPerSample);
  const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);
  const durationSec = bytesPerSec > 0 ? Number((combinedPcm.length / bytesPerSec).toFixed(2)) : 0;

  return { wav, durationSec };
}

export function getWavDurationSeconds(wavBuffer: Buffer): number {
  const info = parseWavBuffer(wavBuffer);
  const bytesPerSec = info.sampleRate * info.channels * (info.bitsPerSample / 8);
  if (bytesPerSec <= 0) return 0;
  return Number((info.pcmData.length / bytesPerSec).toFixed(2));
}
