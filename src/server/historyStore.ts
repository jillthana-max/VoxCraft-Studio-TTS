/**
 * Server-written cloud history (spec §5.11): the server stores the MP3 in Storage and
 * the record in Firestore `users/{uid}/recordings/{id}`; browsers only read and delete.
 * Records carry `expiresAt` so a Firestore TTL policy removes them after 30 days.
 */
import crypto from 'node:crypto';
import type { SaveToHistory, SpeakRequestPayload, SpeakResponsePayload, UsageCostSummary } from '../shared/types.ts';
import { encodeWavBytesToMp3 } from '../utils/mp3Encoder.ts';
import { getAdminServices } from './botArchiveStore.ts';

export const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

function safeId(raw: string, fallback: string): string {
  const cleaned = String(raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || fallback;
}

function clamp(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max);
}

export function buildRecordingDoc(args: {
  uid: string;
  meta: SaveToHistory;
  payload: SpeakRequestPayload;
  durationSec: number;
  fileSizeBytes: number;
  storagePath: string;
  audioUrl: string;
  usage?: UsageCostSummary;
  /** Where each segment sits in the audio; stored only when it matches the segments one to one. */
  segmentTimes?: Array<{ startSec: number; endSec: number; silences?: Array<{ startSec: number; endSec: number }> }>;
  nowMs: number;
}): Record<string, unknown> {
  const { meta, payload, usage, nowMs } = args;
  const times = args.segmentTimes;
  const timeline = times && times.length === payload.segments.length
    ? payload.segments.map((seg, i) => ({
        text: clamp(seg.text, 5000),
        startSec: Math.max(0, Number(times[i].startSec) || 0),
        endSec: Math.max(0, Number(times[i].endSec) || 0),
        ...(times[i].silences?.length
          ? {
              silences: times[i].silences!.slice(0, 200).map((g) => ({
                startSec: Math.max(0, Number(g.startSec) || 0),
                endSec: Math.max(0, Number(g.endSec) || 0),
              })),
            }
          : {}),
      }))
    : undefined;
  const dual = payload.mode === 'dual';
  const scriptText = payload.segments.map((s) => s.text.trim()).filter(Boolean).join('\n\n');
  const expiresAtMs = nowMs + HISTORY_RETENTION_MS;
  return {
    uid: args.uid,
    id: safeId(meta.id, `rec-${nowMs}`),
    title: clamp(meta.title || 'Recording', 160),
    textPreview: clamp(scriptText.replace(/\s+/g, ' '), 600),
    scriptText: clamp(scriptText, 15000),
    mode: ['single', 'segments', 'dual'].includes(payload.mode) ? payload.mode : 'single',
    model: clamp(payload.model, 64),
    language: clamp(payload.language, 32),
    voiceName: clamp(meta.voiceName || payload.voiceRef, 160),
    voiceRef: clamp(payload.voiceRef, 160),
    secondaryVoiceName: dual ? clamp(meta.secondaryVoiceName ?? '', 160) : '',
    secondaryVoiceRef: dual ? clamp(payload.secondaryVoiceRef ?? '', 160) : '',
    ultraHuman: Boolean(payload.ultraHuman),
    autoDirected: Boolean(meta.autoDirected),
    durationSec: Math.max(0, Number(args.durationSec) || 0),
    fileSizeBytes: Math.max(0, args.fileSizeBytes),
    audioFormat: 'mp3',
    storagePath: args.storagePath,
    audioUrl: clamp(args.audioUrl, 1024),
    usageModel: clamp(usage?.model ?? '', 64),
    usageInputTokens: Math.max(0, Number(usage?.inputTokens ?? 0)),
    usageOutputTokens: Math.max(0, Number(usage?.outputTokens ?? 0)),
    usageCostUsd: Math.max(0, Number(usage?.estimatedCostUsd ?? 0)),
    usageCostThb: Math.max(0, Number(usage?.estimatedCostThb ?? 0)),
    createdAtMs: nowMs,
    createdAt: new Date(nowMs),
    updatedAt: new Date(nowMs),
    expiresAtMs,
    expiresAt: new Date(expiresAtMs),
    ...(timeline ? { timeline } : {}),
  };
}

/** Stores one generated clip in the caller's cloud history. null when cloud storage is unavailable. */
export async function saveUserRecording(args: {
  uid: string;
  meta: SaveToHistory;
  payload: SpeakRequestPayload;
  wav: Buffer;
  durationSec: number;
  usage?: UsageCostSummary;
  segmentTimes?: Array<{ startSec: number; endSec: number; silences?: Array<{ startSec: number; endSec: number }> }>;
}): Promise<SpeakResponsePayload['cloud'] | null> {
  const services = getAdminServices();
  if (!services?.bucket || !/^[a-zA-Z0-9_-]{1,128}$/.test(args.uid)) return null;
  const nowMs = Date.now();
  const recordId = safeId(args.meta.id, `rec-${nowMs}`);
  const mp3 = Buffer.from(encodeWavBytesToMp3(new Uint8Array(args.wav), 128));
  if (mp3.length > MAX_AUDIO_BYTES) return null;

  const storagePath = `users/${args.uid}/audio/${recordId}.mp3`;
  const token = crypto.randomUUID();
  await services.bucket.file(storagePath).save(mp3, {
    resumable: false,
    contentType: 'audio/mpeg',
    metadata: { cacheControl: 'private, max-age=31536000', metadata: { firebaseStorageDownloadTokens: token } },
  });
  const audioUrl =
    `https://firebasestorage.googleapis.com/v0/b/${services.bucket.name}/o/` +
    `${encodeURIComponent(storagePath)}?alt=media&token=${token}`;

  const doc = buildRecordingDoc({
    uid: args.uid,
    meta: { ...args.meta, id: recordId },
    payload: args.payload,
    durationSec: args.durationSec,
    fileSizeBytes: mp3.length,
    storagePath,
    audioUrl,
    usage: args.usage,
    segmentTimes: args.segmentTimes,
    nowMs,
  });
  await services.db.doc(`users/${args.uid}/recordings/${recordId}`).set(doc);

  return {
    recordId,
    storagePath,
    audioUrl,
    fileSizeBytes: mp3.length,
    audioFormat: 'mp3',
    expiresAtMs: Number(doc.expiresAtMs),
  };
}
