/**
 * Upstream error sanitization and logging (SEC-016).
 * Maps raw upstream (Gemini / Google API) error text to generic client-facing messages + stable
 * error codes while preserving HTTP status codes and logging sanitized details server-side.
 */
import { firestoreDailyQuotaInfo, isFirestoreDailyQuotaError } from './firestoreQuota.ts';
import { formatRateLimitMessage } from './retryUtils.ts';

export interface SafeUpstreamError {
  status: number;
  code: string;
  message: string;
}

/** Strips API keys, bearer tokens, and managed key secrets before writing error text to logs. */
export function redactErrorSecrets(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/\bvx[ks]_[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_TOKEN]')
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 600);
}

export function mapUpstreamError(
  err: unknown,
  log: (msg: string) => void = (m) => console.error(m),
): SafeUpstreamError {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  let mapped: SafeUpstreamError;

  if (isFirestoreDailyQuotaError(raw)) {
    const { status, code, message } = firestoreDailyQuotaInfo();
    mapped = { status, code, message };
  } else if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    mapped = {
      status: 403,
      code: 'UPSTREAM_AUTH_ERROR',
      message: 'Gemini API key is missing or lacks permission. Please verify your key in Settings > Secrets.',
    };
  } else if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    mapped = {
      status: 429,
      code: 'UPSTREAM_RATE_LIMITED',
      message: formatRateLimitMessage(raw),
    };
  } else if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    mapped = {
      status: 404,
      code: 'UPSTREAM_NOT_FOUND',
      message: 'Requested Gemini model or voice was not found.',
    };
  } else {
    mapped = {
      status: 500,
      code: 'UPSTREAM_ERROR',
      message: 'Unexpected server error while calling Gemini API.',
    };
  }

  if (raw) {
    log(`[upstream-error] status=${mapped.status} code=${mapped.code}: ${redactErrorSecrets(raw)}`);
  }
  return mapped;
}

export function mapUpstreamHttpStatus(
  status: number,
  rawMessage: string,
  context: string,
  log: (msg: string) => void = (m) => console.error(m),
): SafeUpstreamError {
  const safeStatus = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502;
  let code = 'UPSTREAM_ERROR';
  let message = 'Upstream service returned an error. Please try again.';

  const voiceReject =
    safeStatus !== 400
      ? null
      : context === 'voices/replicate'
        ? voiceVerificationFailure(rawMessage)
        : context === 'voices/design' && /blocked by safety/i.test(rawMessage)
          ? {
              code: 'VOICE_PROMPT_BLOCKED',
              message: 'The voice description was blocked by safety policies. Rewrite it and try again.',
            }
          : null;
  if (voiceReject) {
    code = voiceReject.code;
    message = voiceReject.message;
  } else if (safeStatus === 400 || safeStatus === 422) {
    code = 'UPSTREAM_BAD_REQUEST';
    message = 'Request was rejected by the upstream service. Please check your input and try again.';
  } else if (safeStatus === 401 || safeStatus === 403) {
    code = 'UPSTREAM_AUTH_ERROR';
    message = 'Upstream service denied permission.';
  } else if (safeStatus === 404) {
    code = 'UPSTREAM_NOT_FOUND';
    message = 'Requested resource was not found on the upstream service.';
  } else if (safeStatus === 429) {
    code = 'UPSTREAM_RATE_LIMITED';
    message = 'Upstream service rate limit reached. Please wait a moment and try again.';
  }

  if (rawMessage) {
    log(`[upstream-http] context=${context} status=${safeStatus} code=${code}: ${redactErrorSecrets(rawMessage)}`);
  }
  return { status: safeStatus, code, message };
}

/**
 * Gemini voice replication runs verification checks on the two clips and rejects with 400 and a short reason.
 * Map the known reasons to stable codes (the client shows localized guidance); unknown reasons stay generic.
 */
function voiceVerificationFailure(raw: string): { code: string; message: string } | null {
  if (/consent flow failed|didn'?t match the text/i.test(raw)) {
    return {
      code: 'VOICE_CONSENT_MISMATCH',
      message:
        'The consent recording did not match the consent statement. Read the statement exactly, word for word, and record again.',
    };
  }
  if (/voice mismatch/i.test(raw)) {
    return {
      code: 'VOICE_SPEAKER_MISMATCH',
      message: 'The voice sample and the consent recording do not sound like the same speaker.',
    };
  }
  if (/synthetic|watermark|synthid|c2pa/i.test(raw)) {
    return {
      code: 'VOICE_AUDIO_REJECTED',
      message: 'The audio was rejected as not being an original human recording.',
    };
  }
  return null;
}
