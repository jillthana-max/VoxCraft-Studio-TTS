/**
 * Input validation and strict consent-audio persistence for custom voice creation (SEC-011).
 * Voice cloning must never succeed without stored consent audio evidence (docs/rules.md #13).
 */

export class ConsentAudioStorageError extends Error {
  readonly code = 'CONSENT_STORAGE_FAILED';
  readonly status = 503;

  constructor(message = 'Could not store spoken consent audio evidence. Voice cloning was cancelled and refunded.') {
    super(message);
    this.name = 'ConsentAudioStorageError';
  }
}

export interface ValidatedVoiceReplicatePayload {
  displayName: string;
  sourceAudioBase64: string;
  sourceMimeType: string;
  consentAudioBase64: string;
  consentMimeType: string;
  store: boolean;
  acceptedVoiceCloneVersion?: string;
}

export interface ValidatedVoiceDesignPayload {
  displayName: string;
  prompt: string;
  sampleText?: string;
  store: boolean;
}

export type ValidationResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function validateVoiceReplicatePayload(body: unknown): ValidationResult<ValidatedVoiceReplicatePayload> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const obj = body as Record<string, unknown>;
  if (typeof obj.displayName !== 'string' || !obj.displayName.trim()) {
    return { ok: false, error: 'Voice display name is required.' };
  }
  if (
    typeof obj.sourceAudioBase64 !== 'string' ||
    !obj.sourceAudioBase64.trim() ||
    typeof obj.consentAudioBase64 !== 'string' ||
    !obj.consentAudioBase64.trim()
  ) {
    return {
      ok: false,
      error: 'Both reference voice sample audio and spoken consent verification audio are required.',
    };
  }
  if (obj.sourceMimeType !== undefined && obj.sourceMimeType !== null && typeof obj.sourceMimeType !== 'string') {
    return { ok: false, error: 'sourceMimeType must be a string.' };
  }
  if (obj.consentMimeType !== undefined && obj.consentMimeType !== null && typeof obj.consentMimeType !== 'string') {
    return { ok: false, error: 'consentMimeType must be a string.' };
  }

  return {
    ok: true,
    data: {
      displayName: obj.displayName.trim(),
      sourceAudioBase64: obj.sourceAudioBase64,
      sourceMimeType:
        typeof obj.sourceMimeType === 'string' && obj.sourceMimeType.trim() ? obj.sourceMimeType.trim() : 'audio/wav',
      consentAudioBase64: obj.consentAudioBase64,
      consentMimeType:
        typeof obj.consentMimeType === 'string' && obj.consentMimeType.trim() ? obj.consentMimeType.trim() : 'audio/wav',
      store: obj.store === undefined ? true : Boolean(obj.store),
      acceptedVoiceCloneVersion:
        typeof obj.acceptedVoiceCloneVersion === 'string' ? obj.acceptedVoiceCloneVersion : undefined,
    },
  };
}

export function validateVoiceDesignPayload(body: unknown): ValidationResult<ValidatedVoiceDesignPayload> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const obj = body as Record<string, unknown>;
  if (typeof obj.displayName !== 'string' || !obj.displayName.trim() || typeof obj.prompt !== 'string' || !obj.prompt.trim()) {
    return { ok: false, error: 'Both voice name and voice description prompt are required.' };
  }
  if (obj.sampleText !== undefined && obj.sampleText !== null && typeof obj.sampleText !== 'string') {
    return { ok: false, error: 'sampleText must be a string.' };
  }
  const sampleText = typeof obj.sampleText === 'string' && obj.sampleText.trim() ? obj.sampleText.trim() : undefined;

  return {
    ok: true,
    data: {
      displayName: obj.displayName.trim(),
      prompt: obj.prompt.trim(),
      ...(sampleText ? { sampleText } : {}),
      store: obj.store === undefined ? true : Boolean(obj.store),
    },
  };
}

export interface ConsentStorageBucketLike {
  file(path: string): {
    save(data: Buffer, options: { resumable: boolean; contentType: string }): Promise<unknown>;
  };
}

const SAFE_UID = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_VOICE_REF = /^[a-zA-Z0-9_-]{1,160}$/;

/**
 * Stores spoken consent audio strictly as required evidence (spec §5.6, docs/rules.md #13).
 * Never fails silently: throws ConsentAudioStorageError so the caller rolls back the voice and refunds credits.
 */
export async function saveConsentAudioStrict(params: {
  bucket: ConsentStorageBucketLike | null | undefined;
  uid: string;
  voiceRef: string;
  base64: string;
  mimeType?: string;
}): Promise<string> {
  if (!params.bucket) {
    console.error('[voices] Consent audio storage bucket is not configured.');
    throw new ConsentAudioStorageError();
  }
  if (!SAFE_UID.test(params.uid) || !SAFE_VOICE_REF.test(params.voiceRef)) {
    console.error('[voices] Invalid uid or voiceRef when storing consent audio.');
    throw new ConsentAudioStorageError();
  }
  const audioBuffer = Buffer.from(params.base64, 'base64');
  if (audioBuffer.length === 0) {
    throw new ConsentAudioStorageError('Spoken consent audio data is empty or invalid.');
  }

  const storagePath = `consent/${params.uid}/${params.voiceRef}.audio`;
  const contentType =
    typeof params.mimeType === 'string' && params.mimeType.startsWith('audio/') ? params.mimeType : 'audio/wav';
  try {
    await params.bucket.file(storagePath).save(audioBuffer, {
      resumable: false,
      contentType,
    });
    return storagePath;
  } catch (err) {
    console.error('[voices] Could not store consent audio:', err instanceof Error ? err.message : err);
    throw new ConsentAudioStorageError();
  }
}
