import { isCustomVoiceId } from './ttsPayload.ts';

/**
 * Which Google endpoint serves Gemini TTS synthesis.
 * - `aistudio` (default): Gemini API with GEMINI_API_KEY — the original path.
 * - `vertex`: Vertex AI with the Cloud Run service account (ADC), no API key.
 * Only an exact `vertex` value switches; anything else stays on `aistudio`.
 */
export type TtsBackendMode = 'aistudio' | 'vertex';

export interface TtsBackendConfig {
  mode: TtsBackendMode;
  project: string;
  location: string;
}

export function readTtsBackendConfig(env: NodeJS.ProcessEnv): TtsBackendConfig {
  const mode: TtsBackendMode = (env.TTS_BACKEND ?? '').trim().toLowerCase() === 'vertex' ? 'vertex' : 'aistudio';
  return {
    mode,
    project: (env.TTS_VERTEX_PROJECT || env.GOOGLE_CLOUD_PROJECT || '').trim(),
    location: (env.TTS_VERTEX_LOCATION || 'global').trim(),
  };
}

/**
 * Cloned/designed voices (`voice_…`, `voicekey_…`) live under the AI Studio project/key,
 * so any request that uses one stays on `aistudio`. A missing Vertex project also falls
 * back to `aistudio` rather than failing.
 */
export function chooseTtsBackend(config: TtsBackendConfig, voiceRefs: string[]): TtsBackendMode {
  if (config.mode !== 'vertex' || !config.project) return 'aistudio';
  if (voiceRefs.some((ref) => isCustomVoiceId(ref))) return 'aistudio';
  return 'vertex';
}
