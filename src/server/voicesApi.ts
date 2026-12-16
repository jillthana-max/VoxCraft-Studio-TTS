/**
 * Request bodies for the Gemini Voices API (`POST /v1beta/voices`).
 * Schema: https://aistudio.google.com/api-reference/voices.md — replicated audio lives under
 * `voice.replicated.{source_audio,consent_audio}` as flat `{mime_type, data}`; prompted text under
 * `voice.prompted.input`. Unknown fields are rejected by Gemini with HTTP 400.
 */

export const VOICES_MODEL = 'gemini-3.8-flash-tts';

export function buildReplicateVoiceBody(p: {
  displayName: string;
  sourceAudioBase64: string;
  sourceMimeType?: string;
  consentAudioBase64: string;
  consentMimeType?: string;
  store: boolean;
}) {
  return {
    store: Boolean(p.store),
    voice: {
      model: VOICES_MODEL,
      type: 'replicated' as const,
      display_name: p.displayName.trim(),
      replicated: {
        source_audio: { mime_type: p.sourceMimeType || 'audio/wav', data: p.sourceAudioBase64 },
        consent_audio: { mime_type: p.consentMimeType || 'audio/wav', data: p.consentAudioBase64 },
      },
    },
  };
}

export function buildDesignVoiceBody(p: { displayName: string; prompt: string; sampleText?: string; store: boolean }) {
  // sampleText is accepted from the client but the Voices API has no such field; sending it would 400.
  return {
    store: Boolean(p.store),
    voice: {
      model: VOICES_MODEL,
      type: 'prompted' as const,
      display_name: p.displayName.trim(),
      prompted: { input: p.prompt.trim() },
    },
  };
}

/** Voice reference from a create response: `id` (store=true) or `key` (store=false). */
export function extractVoiceRef(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const d = data as Record<string, any>;
  return String(
    d.id ?? d.key ?? d.voice_key ?? d.voiceKey ?? d.voice?.id ?? d.voice?.voice_key ?? d.name ?? '',
  ).replace(/^voices\//, '');
}
