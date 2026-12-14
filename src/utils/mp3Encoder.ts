import { Mp3Encoder } from '@breezystack/lamejs';

interface ParsedWavPcm {
  channels: number;
  sampleRate: number;
  left: Int16Array;
  right?: Int16Array;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Parses a standard RIFF/WAVE 16-bit PCM byte array into Int16 sample channel(s).
 */
export function parseWavPcm16(wavBytes: Uint8Array): ParsedWavPcm | null {
  if (wavBytes.byteLength < 44) return null;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= wavBytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkDataStart + 16 <= wavBytes.byteLength) {
      audioFormat = view.getUint16(chunkDataStart, true);
      channels = view.getUint16(chunkDataStart + 2, true);
      sampleRate = view.getUint32(chunkDataStart + 4, true);
      bitsPerSample = view.getUint16(chunkDataStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, wavBytes.byteLength - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize <= 0) {
    return null;
  }

  const totalSamples = Math.floor(dataSize / 2);
  if (channels <= 1) {
    const left = new Int16Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) {
      left[i] = view.getInt16(dataOffset + i * 2, true);
    }
    return { channels: 1, sampleRate, left };
  }

  const frames = Math.floor(totalSamples / channels);
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    left[i] = view.getInt16(dataOffset + i * channels * 2, true);
    right[i] = view.getInt16(dataOffset + (i * channels + 1) * 2, true);
  }
  return { channels: 2, sampleRate, left, right };
}

/**
 * Encodes 16-bit PCM channel data directly into MP3 bytes using lamejs.
 */
export function encodePcm16ToMp3(
  left: Int16Array,
  sampleRate: number,
  right?: Int16Array,
  kbps = 128,
): Uint8Array {
  const channels = right ? 2 : 1;
  const encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const blockSize = 1152;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for (let i = 0; i < left.length; i += blockSize) {
    const leftSlice = left.subarray(i, i + blockSize);
    const mp3buf = right
      ? encoder.encodeBuffer(leftSlice, right.subarray(i, i + blockSize))
      : encoder.encodeBuffer(leftSlice);
    if (mp3buf.length > 0) {
      chunks.push(new Uint8Array(mp3buf));
      totalBytes += mp3buf.length;
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    chunks.push(new Uint8Array(flushed));
    totalBytes += flushed.length;
  }

  const output = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  return output;
}

/**
 * Converts a WAV Uint8Array directly into MP3 bytes (works in both Node and Browser).
 */
export function encodeWavBytesToMp3(wavBytes: Uint8Array, kbps = 128): Uint8Array {
  const parsed = parseWavPcm16(wavBytes);
  if (!parsed) {
    throw new Error('Input is not a valid 16-bit PCM WAV buffer.');
  }
  return encodePcm16ToMp3(parsed.left, parsed.sampleRate, parsed.right, kbps);
}

/**
 * Converts a browser audio Blob (WAV or WebAudio-decodable) into an audio/mpeg (.mp3) Blob.
 */
export async function convertAudioBlobToMp3Blob(blob: Blob, kbps = 128): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  const parsed = parseWavPcm16(bytes);
  if (parsed) {
    const mp3Bytes = encodePcm16ToMp3(parsed.left, parsed.sampleRate, parsed.right, kbps);
    return new Blob([mp3Bytes.buffer as ArrayBuffer], { type: 'audio/mpeg' });
  }

  // Fallback for non-PCM blobs via Web Audio decoding
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  await ctx.close();

  const floatToInt16 = (f32: Float32Array): Int16Array => {
    const out = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  };

  const left = floatToInt16(decoded.getChannelData(0));
  const right =
    decoded.numberOfChannels > 1 ? floatToInt16(decoded.getChannelData(1)) : undefined;
  const mp3Bytes = encodePcm16ToMp3(left, decoded.sampleRate, right, kbps);
  return new Blob([mp3Bytes.buffer as ArrayBuffer], { type: 'audio/mpeg' });
}
