import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import {
  getCurrentMonthKey,
  normalizeCostLedger,
} from '../shared/costUtils';
import { isSafeStorageUrl, sanitizeFirestoreId } from '../shared/cloudHelpers';
import type {
  CostLedger,
  GeminiTtsModelId,
  HistoryRecord,
  StudioPreferences,
  UsageCostSummary,
  VoiceEntry,
  VoicePitch,
} from '../shared/types';
import { convertAudioBlobToMp3Blob } from './mp3Encoder';
import { db, handleFirestoreError, OperationType, storage } from './firebase';

const MAX_STORAGE_AUDIO_BYTES = 24 * 1024 * 1024; // Stays strictly under 25 MB Storage Rule limit
const MAX_FETCH_LIMIT = 100;

export interface CloudStudioBundle {
  preferences: StudioPreferences | null;
  costLedger: CostLedger | null;
  favorites: VoiceEntry[];
  customVoices: VoiceEntry[];
  recordings: HistoryRecord[];
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function toSavedVoicePayload(uid: string, docId: string, voice: VoiceEntry) {
  const safeKind = ['prebuilt', 'cloned_id', 'replicated', 'designed'].includes(voice.kind)
    ? voice.kind
    : 'prebuilt';
  const safeGender = ['female', 'male', 'neutral'].includes(voice.gender)
    ? voice.gender
    : 'neutral';
  const safePitch =
    voice.pitch && ['low', 'medium', 'high'].includes(voice.pitch) ? voice.pitch : '';

  return {
    uid,
    id: docId,
    name: clampStr(voice.name || voice.voiceRef, 120) || 'Voice',
    kind: safeKind,
    voiceRef: clampStr(voice.voiceRef, 160) || docId,
    gender: safeGender,
    pitch: safePitch,
    languageCode: clampStr(voice.languageCode ?? 'multilingual', 32),
    accent: clampStr(voice.accent ?? '', 64),
    traitEn: clampStr(voice.traitEn ?? '', 120),
    traitTh: clampStr(voice.traitTh ?? '', 120),
    descriptionEn: clampStr(voice.descriptionEn ?? '', 400),
    descriptionTh: clampStr(voice.descriptionTh ?? '', 400),
    fromExtendedCatalog: Boolean(voice.fromExtendedCatalog),
    createdAtMs: Math.max(0, Number(voice.createdAt) || Date.now()),
  };
}

function fromSavedVoiceDoc(data: Record<string, unknown>): VoiceEntry {
  const pitchStr = String(data.pitch ?? '');
  const pitch: VoicePitch | undefined =
    pitchStr === 'low' || pitchStr === 'medium' || pitchStr === 'high' ? pitchStr : undefined;
  return {
    id: String(data.id ?? ''),
    name: String(data.name ?? ''),
    kind: (data.kind as VoiceEntry['kind']) || 'prebuilt',
    voiceRef: String(data.voiceRef ?? ''),
    gender: (data.gender as VoiceEntry['gender']) || 'neutral',
    pitch,
    languageCode: String(data.languageCode ?? 'multilingual') || undefined,
    accent: String(data.accent ?? '') || undefined,
    traitEn: String(data.traitEn ?? ''),
    traitTh: String(data.traitTh ?? ''),
    descriptionEn: String(data.descriptionEn ?? ''),
    descriptionTh: String(data.descriptionTh ?? ''),
    fromExtendedCatalog: Boolean(data.fromExtendedCatalog),
    createdAt: Number(data.createdAtMs ?? 0) || undefined,
  };
}

function fromRecordingDoc(data: Record<string, unknown>): HistoryRecord {
  const scriptText = String(data.scriptText ?? data.textPreview ?? '');
  const rawUrl = String(data.audioUrl ?? '');
  const safeUrl = isSafeStorageUrl(rawUrl) ? rawUrl : undefined;
  const usageUsd = Number(data.usageCostUsd ?? 0);
  const usageThb = Number(data.usageCostThb ?? 0);
  const usageModel = String(data.usageModel ?? '');
  const usage: UsageCostSummary | undefined = usageModel
    ? {
        model: usageModel,
        action: 'generate',
        inputTokens: Math.max(0, Number(data.usageInputTokens ?? 0)),
        outputTokens: Math.max(0, Number(data.usageOutputTokens ?? 0)),
        estimatedCostUsd: Math.max(0, usageUsd),
        estimatedCostThb: Math.max(0, usageThb),
        timestamp: Number(data.createdAtMs ?? Date.now()),
      }
    : undefined;

  return {
    id: String(data.id ?? ''),
    title: String(data.title ?? 'Recording'),
    textPreview: String(data.textPreview ?? ''),
    mode: (data.mode as HistoryRecord['mode']) || 'single',
    model: (data.model as GeminiTtsModelId) || 'gemini-3.8-flash-tts',
    language: String(data.language ?? 'th'),
    voiceName: String(data.voiceName ?? ''),
    voiceRef: String(data.voiceRef ?? ''),
    secondaryVoiceName: String(data.secondaryVoiceName ?? '') || undefined,
    secondaryVoiceRef: String(data.secondaryVoiceRef ?? '') || undefined,
    ultraHuman: Boolean(data.ultraHuman),
    autoDirected: Boolean(data.autoDirected),
    durationSec: Math.max(0, Number(data.durationSec ?? 0)),
    fileSizeBytes: Math.max(0, Number(data.fileSizeBytes ?? 0)),
    createdAt: Math.max(0, Number(data.createdAtMs ?? Date.now())),
    segments: [
      {
        id: `seg-cloud-${String(data.id ?? Date.now())}`,
        speaker: 'A',
        text: scriptText,
        emotion: 'natural',
        customStyle: '',
        speed: 1.0,
        pauseAfterMs: 0,
      },
    ],
    usage,
    audioUrl: safeUrl,
    storagePath: String(data.storagePath ?? '') || undefined,
    audioFormat: data.audioFormat === 'wav' ? 'wav' : 'mp3',
    syncedToCloud: true,
    audioBlob: null,
  };
}

/**
 * Loads all cloud-synced state for the verified owner in bounded queries.
 */
export async function loadCloudStudioState(uid: string): Promise<CloudStudioBundle> {
  const safeUid = sanitizeFirestoreId(uid);

  const [prefsSnap, ledgerSnap, favsSnap, customSnap, recsSnap] = await Promise.all([
    getDoc(doc(db, 'users', safeUid, 'meta', 'preferences')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, `users/${safeUid}/meta/preferences`),
    ),
    getDoc(doc(db, 'users', safeUid, 'meta', 'costLedger')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, `users/${safeUid}/meta/costLedger`),
    ),
    getDocs(
      query(
        collection(db, 'users', safeUid, 'favorites'),
        where('uid', '==', safeUid),
        limit(MAX_FETCH_LIMIT),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${safeUid}/favorites`)),
    getDocs(
      query(
        collection(db, 'users', safeUid, 'customVoices'),
        where('uid', '==', safeUid),
        limit(MAX_FETCH_LIMIT),
      ),
    ).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, `users/${safeUid}/customVoices`),
    ),
    getDocs(
      query(
        collection(db, 'users', safeUid, 'recordings'),
        where('uid', '==', safeUid),
        limit(MAX_FETCH_LIMIT),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `users/${safeUid}/recordings`)),
  ]);

  let preferences: StudioPreferences | null = null;
  if (prefsSnap.exists()) {
    const d = prefsSnap.data();
    preferences = {
      theme: d.theme === 'light' || d.theme === 'analog' ? d.theme : 'dark',
      locale: d.locale === 'en' ? 'en' : 'th',
      defaultModel: (d.defaultModel as GeminiTtsModelId) || 'gemini-3.8-flash-tts',
      defaultLanguage: String(d.defaultLanguage ?? 'th'),
      defaultVoiceRef: String(d.defaultVoiceRef ?? 'Kore'),
    };
  }

  let costLedger: CostLedger | null = null;
  if (ledgerSnap.exists()) {
    const d = ledgerSnap.data();
    const lastCallModel = String(d.lastCallModel ?? '');
    const lastCall: UsageCostSummary | null = lastCallModel
      ? {
          model: lastCallModel,
          action: (d.lastCallAction as UsageCostSummary['action']) || 'generate',
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: Math.max(0, Number(d.lastCallUsd ?? 0)),
          estimatedCostThb: Math.max(0, Number(d.lastCallThb ?? 0)),
          cached: Boolean(d.lastCallCached),
          timestamp: Math.max(0, Number(d.lastCallAtMs ?? 0)),
        }
      : null;

    costLedger = normalizeCostLedger({
      totalCostUsd: Number(d.totalCostUsd ?? 0),
      totalCostThb: Number(d.totalCostThb ?? 0),
      totalCalls: Number(d.totalCalls ?? 0),
      cachedPreviewHits: Number(d.cachedPreviewHits ?? 0),
      monthKey: String(d.monthKey ?? getCurrentMonthKey()),
      monthCostUsd: Number(d.monthCostUsd ?? 0),
      monthCostThb: Number(d.monthCostThb ?? 0),
      monthCalls: Number(d.monthCalls ?? 0),
      lastCall,
    });
  }

  const favorites = favsSnap.docs
    .map((s) => fromSavedVoiceDoc(s.data()))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const customVoices = customSnap.docs
    .map((s) => fromSavedVoiceDoc(s.data()))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const recordings = recsSnap.docs
    .map((s) => fromRecordingDoc(s.data()))
    .sort((a, b) => b.createdAt - a.createdAt);

  return { preferences, costLedger, favorites, customVoices, recordings };
}

export async function saveCloudPreferences(
  uid: string,
  prefs: StudioPreferences,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = `users/${safeUid}/meta/preferences`;
  const ref = doc(db, 'users', safeUid, 'meta', 'preferences');
  const fields = {
    theme: prefs.theme === 'light' || prefs.theme === 'analog' ? prefs.theme : 'dark',
    locale: prefs.locale === 'en' ? 'en' : 'th',
    defaultModel: clampStr(prefs.defaultModel, 64) || 'gemini-3.8-flash-tts',
    defaultLanguage: clampStr(prefs.defaultLanguage, 32) || 'th',
    defaultVoiceRef: clampStr(prefs.defaultVoiceRef, 160) || 'Kore',
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: safeUid,
        ...fields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, fields);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveCloudCostLedger(uid: string, ledger: CostLedger): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const normalized = normalizeCostLedger(ledger);
  const path = `users/${safeUid}/meta/costLedger`;
  const ref = doc(db, 'users', safeUid, 'meta', 'costLedger');
  const fields = {
    totalCostUsd: Math.max(0, Number(normalized.totalCostUsd) || 0),
    totalCostThb: Math.max(0, Number(normalized.totalCostThb) || 0),
    totalCalls: Math.max(0, Math.round(Number(normalized.totalCalls) || 0)),
    cachedPreviewHits: Math.max(0, Math.round(Number(normalized.cachedPreviewHits) || 0)),
    monthKey: normalized.monthKey,
    monthCostUsd: Math.max(0, Number(normalized.monthCostUsd) || 0),
    monthCostThb: Math.max(0, Number(normalized.monthCostThb) || 0),
    monthCalls: Math.max(0, Math.round(Number(normalized.monthCalls) || 0)),
    lastCallModel: clampStr(normalized.lastCall?.model ?? '', 64),
    lastCallAction: clampStr(normalized.lastCall?.action ?? '', 32),
    lastCallUsd: Math.max(0, Number(normalized.lastCall?.estimatedCostUsd ?? 0)),
    lastCallThb: Math.max(0, Number(normalized.lastCall?.estimatedCostThb ?? 0)),
    lastCallCached: Boolean(normalized.lastCall?.cached),
    lastCallAtMs: Math.max(0, Number(normalized.lastCall?.timestamp ?? 0)),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: safeUid,
        ...fields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, fields);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertCloudFavoriteVoice(uid: string, voice: VoiceEntry): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(`fav_${voice.voiceRef}`, 'fav');
  const path = `users/${safeUid}/favorites/${docId}`;
  const ref = doc(db, 'users', safeUid, 'favorites', docId);
  const payload = toSavedVoicePayload(safeUid, docId, voice);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { uid: _u, id: _i, createdAtMs: _c, ...updatable } = payload;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudFavoriteVoice(uid: string, voiceRef: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(`fav_${voiceRef}`, 'fav');
  const path = `users/${safeUid}/favorites/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'favorites', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertCloudCustomVoice(uid: string, voice: VoiceEntry): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(voice.id || `custom_${voice.voiceRef}`, 'voice');
  const path = `users/${safeUid}/customVoices/${docId}`;
  const ref = doc(db, 'users', safeUid, 'customVoices', docId);
  const payload = toSavedVoicePayload(safeUid, docId, { ...voice, id: docId });

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const { uid: _u, id: _i, createdAtMs: _c, ...updatable } = payload;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudCustomVoice(uid: string, id: string): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(id, 'voice');
  const path = `users/${safeUid}/customVoices/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'customVoices', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Compresses the generated WAV into MP3 (~10x smaller), uploads to Firebase Storage
 * at users/{uid}/audio/{recordId}.mp3 (matching the published Storage Rules),
 * and writes metadata to Firestore /users/{uid}/recordings/{recordId}.
 */
export async function uploadAndSaveCloudRecording(
  uid: string,
  record: HistoryRecord,
): Promise<{ audioUrl: string; storagePath: string; fileSizeBytes: number; audioFormat: 'mp3' }> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(record.id, 'rec');
  const storagePath = `users/${safeUid}/audio/${docId}.mp3`;

  if (!record.audioBlob) {
    throw new Error('Missing audio data to upload.');
  }

  // Convert WAV to MP3 (128kbps) to keep Storage usage tiny within the 1 GB free tier
  const mp3Blob =
    record.audioBlob.type === 'audio/mpeg'
      ? record.audioBlob
      : await convertAudioBlobToMp3Blob(record.audioBlob, 128);

  if (mp3Blob.size >= MAX_STORAGE_AUDIO_BYTES) {
    throw new Error('Audio file exceeds the 25 MB cloud storage limit.');
  }

  const fileRef = storageRef(storage, storagePath);
  await uploadBytes(fileRef, mp3Blob, {
    contentType: 'audio/mpeg',
    cacheControl: 'private, max-age=31536000',
  });
  const audioUrl = await getDownloadURL(fileRef);

  const scriptText =
    record.segments && record.segments.length > 0
      ? record.segments
          .map((s) => s.text.trim())
          .filter(Boolean)
          .join('\n\n')
      : record.textPreview;

  const docPath = `users/${safeUid}/recordings/${docId}`;
  const docRef = doc(db, 'users', safeUid, 'recordings', docId);
  try {
    await setDoc(docRef, {
      uid: safeUid,
      id: docId,
      title: clampStr(record.title || 'Recording', 160) || 'Recording',
      textPreview: clampStr(record.textPreview, 600),
      scriptText: clampStr(scriptText, 15000),
      mode: ['single', 'segments', 'dual'].includes(record.mode) ? record.mode : 'single',
      model: clampStr(record.model, 64) || 'gemini-3.8-flash-tts',
      language: clampStr(record.language, 32) || 'th',
      voiceName: clampStr(record.voiceName || record.voiceRef, 160) || 'Voice',
      voiceRef: clampStr(record.voiceRef, 160) || 'Kore',
      secondaryVoiceName: clampStr(record.secondaryVoiceName ?? '', 160),
      secondaryVoiceRef: clampStr(record.secondaryVoiceRef ?? '', 160),
      ultraHuman: Boolean(record.ultraHuman),
      autoDirected: Boolean(record.autoDirected),
      durationSec: Math.max(0, Number(record.durationSec) || 0),
      fileSizeBytes: mp3Blob.size,
      audioFormat: 'mp3',
      storagePath,
      audioUrl: clampStr(audioUrl, 1024),
      usageModel: clampStr(record.usage?.model ?? '', 64),
      usageInputTokens: Math.max(0, Number(record.usage?.inputTokens ?? 0)),
      usageOutputTokens: Math.max(0, Number(record.usage?.outputTokens ?? 0)),
      usageCostUsd: Math.max(0, Number(record.usage?.estimatedCostUsd ?? 0)),
      usageCostThb: Math.max(0, Number(record.usage?.estimatedCostThb ?? 0)),
      createdAtMs: Math.max(0, Number(record.createdAt) || Date.now()),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  return {
    audioUrl,
    storagePath,
    fileSizeBytes: mp3Blob.size,
    audioFormat: 'mp3',
  };
}

export async function deleteCloudRecording(
  uid: string,
  recordId: string,
  storagePath?: string,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(uid);
  const docId = sanitizeFirestoreId(recordId, 'rec');
  const docPath = `users/${safeUid}/recordings/${docId}`;

  try {
    await deleteDoc(doc(db, 'users', safeUid, 'recordings', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }

  const targetStoragePath = storagePath || `users/${safeUid}/audio/${docId}.mp3`;
  try {
    await deleteObject(storageRef(storage, targetStoragePath));
  } catch {
    // Ignore object-not-found errors if the recording was local-only or already removed
  }
}
