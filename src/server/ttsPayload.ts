import {
  CLASSIC_PREBUILT_VOICE_NAMES,
  EMOTION_PRESETS,
  GEMINI_TTS_MODELS,
  SUPPORTED_LANGUAGES,
} from '../shared/catalog.ts';
import type { GeminiTtsModelId, SpeakRequestPayload } from '../shared/types.ts';
import { billableTextChars, toModelPauseTags } from '../shared/pauseTags.ts';

export function isCustomVoiceId(voiceRef: string): boolean {
  const trimmed = voiceRef.trim();
  return trimmed.startsWith('voice_') || trimmed.startsWith('voicekey_');
}

export function buildVoiceConfig(voiceRef: string): Record<string, unknown> {
  const trimmed = voiceRef.trim() || 'Kore';
  if (CLASSIC_PREBUILT_VOICE_NAMES.has(trimmed)) {
    return {
      prebuiltVoiceConfig: {
        voiceName: trimmed,
      },
    };
  }
  // Supports custom cloned/designed IDs (voice_..., voicekey_...) AND Gemini 3.8 2,000+ extended catalog voice IDs
  return { voice: trimmed };
}

export function describeSpeed(speed: number): string {
  if (speed <= 0.8) return 'slow, unhurried pace';
  if (speed <= 0.92) return 'slightly slower, relaxed pace';
  if (speed >= 1.25) return 'brisk, fast-paced delivery';
  if (speed >= 1.1) return 'slightly faster, energetic pace';
  return 'natural conversational pace';
}

export function buildStyleDirective(opts: {
  emotion: string;
  customStyle?: string;
  language?: string;
  speed?: number;
  ultraHuman?: boolean;
}): string {
  const parts: string[] = [];

  const preset = EMOTION_PRESETS.find((e) => e.id === opts.emotion);
  if (preset) {
    parts.push(preset.directive);
  } else if (opts.emotion && opts.emotion.trim()) {
    parts.push(opts.emotion.trim());
  }

  if (opts.customStyle && opts.customStyle.trim()) {
    parts.push(opts.customStyle.trim());
  }

  if (typeof opts.speed === 'number' && Math.abs(opts.speed - 1.0) >= 0.05) {
    parts.push(describeSpeed(opts.speed));
  }

  if (opts.language && opts.language !== 'auto') {
    const lang = SUPPORTED_LANGUAGES.find((l) => l.code === opts.language);
    if (lang) {
      parts.push(`spoken fluently in ${lang.labelEn}`);
    }
  }

  if (opts.ultraHuman) {
    parts.push(
      'ultra-realistic human presence with natural micro-pauses, organic inhalation breaths, subtle pitch variation, and authentic emotional cadence — never robotic or flat',
    );
  }

  return parts.join('; ');
}

export function splitTextIntoSegments(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split first by paragraph breaks, then by sentence boundaries while keeping tags intact
  const paragraphs = normalized
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const result: string[] = [];
  for (const para of paragraphs) {
    // Split on English/universal sentence endings (.!? followed by space) or Thai double spaces / ellipsis breaks
    const chunks = para
      .split(/(?<=[.!?])\s+|\s{2,}/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (chunks.length > 0) {
      result.push(...chunks);
    }
  }

  return result;
}

export function supportsSpeechMetadata(model: GeminiTtsModelId): boolean {
  const info = GEMINI_TTS_MODELS.find((m) => m.id === model);
  return info ? info.supportsSpeechMetadata : model.startsWith('gemini-3.8');
}

export function sanitizeTextForModel(text: string, model: GeminiTtsModelId): string {
  const info = GEMINI_TTS_MODELS.find((m) => m.id === model);
  const withPauses = toModelPauseTags(text);
  if (info?.supportsVocalBursts) {
    return withPauses.trim();
  }
  // Models without native vocal burst tag support: convert tags to natural punctuation so they aren't read literally
  return withPauses
    .replace(/\[pause [\d.]+s\]/g, '... ')
    .replace(/<breath>/gi, '... ')
    .replace(/<sigh>/gi, '... ')
    .replace(/<laugh>/gi, ' haha, ')
    .replace(/<gasp>/gi, ' oh! ')
    .replace(/\|(mhm|yeah)\|/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Style text goes to Gemini with each segment, so it is capped and billed like spoken text. */
export const MAX_STYLE_CHARS = 300;
export const MAX_EMOTION_CHARS = 60;
export const MAX_SPEAKER_NAME_CHARS = 40;

const clip = (v: unknown, max: number, fallback = ''): string =>
  typeof v === 'string' ? v.slice(0, max) : fallback;

/** Characters billed for a speak request: each segment's text (pauses at 10 chars/sec) plus the style sent with it. */
export function billableChars(data: SpeakRequestPayload): number {
  return data.segments.reduce(
    (acc, seg) => acc + billableTextChars(seg.text) + (seg.customStyle || data.globalStyle || '').length,
    0,
  );
}

export function validateSpeakRequest(
  payload: Partial<SpeakRequestPayload> | null | undefined,
): { ok: true; data: SpeakRequestPayload } | { ok: false; error: string } {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: 'Invalid request payload.' };
  }

  const validModels = new Set(GEMINI_TTS_MODELS.map((m) => m.id));
  const model = payload.model && validModels.has(payload.model)
    ? payload.model
    : 'gemini-3.8-flash-tts';

  const segments = Array.isArray(payload.segments)
    ? payload.segments.filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0)
    : [];

  if (segments.length === 0) {
    return { ok: false, error: 'Please enter text in at least one segment before generating speech.' };
  }

  if (segments.length > 30) {
    return { ok: false, error: 'Maximum 30 segments per generation.' };
  }

  const voiceRef = typeof payload.voiceRef === 'string' && payload.voiceRef.trim()
    ? payload.voiceRef.trim()
    : 'Kore';

  const mode = payload.mode === 'segments' || payload.mode === 'dual' ? payload.mode : 'single';

  return {
    ok: true,
    data: {
      model,
      mode,
      language: typeof payload.language === 'string' ? payload.language : 'auto',
      voiceRef,
      secondaryVoiceRef:
        typeof payload.secondaryVoiceRef === 'string' && payload.secondaryVoiceRef.trim()
          ? payload.secondaryVoiceRef.trim()
          : 'Puck',
      speakerAName: clip(payload.speakerAName, 500).trim().slice(0, MAX_SPEAKER_NAME_CHARS) || 'SpeakerA',
      speakerBName: clip(payload.speakerBName, 500).trim().slice(0, MAX_SPEAKER_NAME_CHARS) || 'SpeakerB',
      ultraHuman: Boolean(payload.ultraHuman),
      globalSpeed:
        typeof payload.globalSpeed === 'number' && !Number.isNaN(payload.globalSpeed)
          ? Math.max(0.7, Math.min(1.4, payload.globalSpeed))
          : 1.0,
      globalStyle: clip(payload.globalStyle, MAX_STYLE_CHARS),
      segments: segments.map((s) => ({
        speaker: s.speaker === 'B' ? 'B' : 'A',
        text: s.text.trim(),
        emotion: clip(s.emotion, MAX_EMOTION_CHARS, 'natural'),
        customStyle: clip(s.customStyle, MAX_STYLE_CHARS),
        speed:
          typeof s.speed === 'number' && !Number.isNaN(s.speed)
            ? Math.max(0.7, Math.min(1.4, s.speed))
            : 1.0,
        pauseAfterMs:
          typeof s.pauseAfterMs === 'number' && !Number.isNaN(s.pauseAfterMs)
            ? Math.max(0, Math.min(3000, Math.round(s.pauseAfterMs)))
            : 0,
      })),
      ...(cleanSaveToHistory(payload.saveToHistory) ? { saveToHistory: cleanSaveToHistory(payload.saveToHistory) } : {}),
    },
  };
}

function cleanSaveToHistory(raw: unknown): SpeakRequestPayload['saveToHistory'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!id) return undefined;
  return {
    id,
    title: String(r.title ?? '').slice(0, 160),
    voiceName: String(r.voiceName ?? '').slice(0, 160),
    ...(typeof r.secondaryVoiceName === 'string' ? { secondaryVoiceName: r.secondaryVoiceName.slice(0, 160) } : {}),
    autoDirected: r.autoDirected === true,
  };
}
