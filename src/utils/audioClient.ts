import JSZip from 'jszip';
import { srtForRecord } from '../shared/subtitles.ts';
import type { AppLocale, HistoryRecord } from '../shared/types';
import { convertAudioBlobToMp3Blob } from './mp3Encoder';
import { saveFile } from './saveFile';

export function base64ToBlob(base64: string, mimeType = 'audio/wav'): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function encodeFloat32ToWav(samples: Float32Array, sampleRate: number): Blob {
  const numBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + numBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numBytes, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Decodes browser-recorded audio (WebM/Opus/MP3/WAV) and resamples to 24kHz mono 16-bit WAV
 * for clean Gemini Voices API replication uploads.
 */
export async function convertBlobToWavBase64(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    await ctx.close();

    const targetRate = 24000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const channelData = rendered.getChannelData(0);
    const wavBlob = encodeFloat32ToWav(channelData, targetRate);
    const base64 = await blobToBase64(wavBlob);
    return { base64, mimeType: 'audio/wav' };
  } catch {
    // Fallback to original encoding if Web Audio decoding fails
    const base64 = await blobToBase64(blob);
    return { base64, mimeType: blob.type || 'audio/wav' };
  }
}

export async function extractWaveformPeaks(blob: Blob, bars = 48): Promise<number[]> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    await ctx.close();

    const data = decoded.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(data.length / bars));
    const peaks: number[] = [];
    let maxPeak = 0.01;

    for (let i = 0; i < bars; i++) {
      const start = i * blockSize;
      const end = Math.min(start + blockSize, data.length);
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += Math.abs(data[j]);
      }
      const avg = sum / Math.max(1, end - start);
      peaks.push(avg);
      if (avg > maxPeak) maxPeak = avg;
    }

    return peaks.map((p) => Math.max(0.12, Math.min(1, p / maxPeak)));
  } catch {
    return Array.from({ length: bars }, (_, idx) => 0.25 + 0.55 * Math.abs(Math.sin(idx * 0.45)));
  }
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return cleaned || 'voxcraft_audio';
}

export function downloadBlob(blob: Blob, filename: string): void {
  // Not awaited: on iPhone it stays pending while the share sheet is open
  void saveFile(blob, filename);
}

export function triggerSafeUrlDownload(url: string, filename: string): void {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' ||
      (parsed.hostname !== 'firebasestorage.googleapis.com' &&
        parsed.hostname !== 'storage.googleapis.com')
    ) {
      return;
    }
    const a = document.createElement('a');
    a.href = parsed.toString();
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    // Ignore malformed URLs
  }
}

export async function resolveRecordAudioBlob(record: HistoryRecord): Promise<Blob | null> {
  if (record.audioBlob) return record.audioBlob;
  if (!record.audioUrl) return null;
  try {
    const parsed = new URL(record.audioUrl);
    if (
      parsed.protocol !== 'https:' ||
      (parsed.hostname !== 'firebasestorage.googleapis.com' &&
        parsed.hostname !== 'storage.googleapis.com')
    ) {
      return null;
    }
    // no-store: the player may have cached this file without the CORS header, which would fail here
    const resp = await fetch(parsed.toString(), { cache: 'no-store' });
    if (!resp.ok) return null;
    return await resp.blob();
  } catch {
    return null;
  }
}

export async function downloadAudioAsMp3(blob: Blob, baseFilename: string): Promise<void> {
  const mp3Blob =
    blob.type === 'audio/mpeg' ? blob : await convertAudioBlobToMp3Blob(blob, 128);
  const cleanName = baseFilename.replace(/\.(wav|mp3)$/i, '');
  downloadBlob(mp3Blob, `${cleanName}.mp3`);
}

export async function downloadRecordMp3(record: HistoryRecord): Promise<void> {
  const baseName = `${sanitizeFilename(record.title)}_${sanitizeFilename(record.voiceName)}`;
  const blob = await resolveRecordAudioBlob(record);
  if (blob) {
    await downloadAudioAsMp3(blob, baseName);
    return;
  }
  if (record.audioUrl) {
    triggerSafeUrlDownload(record.audioUrl, `${baseName}.mp3`);
  }
}

export async function downloadRecordWav(record: HistoryRecord): Promise<void> {
  const baseName = `${sanitizeFilename(record.title)}_${sanitizeFilename(record.voiceName)}`;
  const blob = await resolveRecordAudioBlob(record);
  if (blob) {
    downloadBlob(blob, `${baseName}.${blob.type === 'audio/mpeg' ? 'mp3' : 'wav'}`);
    return;
  }
  if (record.audioUrl) {
    triggerSafeUrlDownload(record.audioUrl, `${baseName}.${record.audioFormat || 'mp3'}`);
  }
}

/** Subtitle file (SRT) for a recording; times come from the server's segment timeline when available. */
export function downloadRecordSrt(record: HistoryRecord): void {
  const baseName = `${sanitizeFilename(record.title)}_${sanitizeFilename(record.voiceName)}`;
  const srt = srtForRecord(record);
  downloadBlob(new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }), `${baseName}.srt`);
}

export async function downloadHistoryAsZip(
  records: HistoryRecord[],
  format: 'wav' | 'mp3' = 'wav',
): Promise<number> {
  if (records.length === 0) return 0;
  const zip = new JSZip();
  let added = 0;

  for (let index = 0; index < records.length; index++) {
    const rec = records[index];
    const blob = await resolveRecordAudioBlob(rec);
    if (!blob) continue;

    const num = String(index + 1).padStart(2, '0');
    const safeTitle = sanitizeFilename(rec.title);
    const safeVoice = sanitizeFilename(rec.voiceName);
    if (format === 'mp3') {
      const mp3Blob =
        blob.type === 'audio/mpeg' ? blob : await convertAudioBlobToMp3Blob(blob, 128);
      zip.file(`${num}_${safeTitle}_${safeVoice}.mp3`, mp3Blob);
      added++;
    } else {
      const ext = blob.type === 'audio/mpeg' ? 'mp3' : 'wav';
      zip.file(`${num}_${safeTitle}_${safeVoice}.${ext}`, blob);
      added++;
    }
  }

  if (added === 0) return 0;
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const stamp = new Date().toISOString().slice(0, 10);
  downloadBlob(zipBlob, `voxcraft_${format}_${stamp}_${added}files.zip`);
  return added;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(ts: number, locale: AppLocale): string {
  try {
    return new Intl.DateTimeFormat(locale === 'th' ? 'th-TH' : 'en-US', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}
