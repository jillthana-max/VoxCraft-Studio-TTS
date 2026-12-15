/**
 * "เพิ่มเสียงธรรมชาติ": adds vocal tags and short pauses inside each segment the user
 * wrote, without splitting or rewording (owner's design, 2026-12-14). Splitting into
 * many segments made the tone jump between Gemini calls, so this keeps one segment =
 * one call and only enriches the text.
 */
import {
  ALL_NATURAL_VOICE_TAGS,
  MAX_AUTO_PAUSE_SEC,
  clampAutoPauses,
  spokenText,
  stripDisallowedVocalTags,
  type NaturalVoiceTag,
} from '../shared/pauseTags.ts';

export { ALL_NATURAL_VOICE_TAGS, type NaturalVoiceTag };
export type NaturalVoiceTagsSource = 'argument' | 'key_default' | 'all';
export const NATURALIZE_MAX_SEGMENTS = 30;

const ALLOWED_TAG_SET = new Set<string>(ALL_NATURAL_VOICE_TAGS);

/**
 * Resolves effective allowed vocal tags at request time in one place:
 * explicit argument > API key default > all four tags.
 */
export function resolveNaturalVoiceTags(
  argumentTags: readonly NaturalVoiceTag[] | undefined,
  keyDefaultTags: readonly NaturalVoiceTag[] | undefined,
): { tags: NaturalVoiceTag[]; source: NaturalVoiceTagsSource } {
  if (argumentTags !== undefined) {
    return {
      tags: ALL_NATURAL_VOICE_TAGS.filter((t) => argumentTags.includes(t)),
      source: 'argument',
    };
  }
  if (keyDefaultTags !== undefined) {
    return {
      tags: ALL_NATURAL_VOICE_TAGS.filter((t) => keyDefaultTags.includes(t)),
      source: 'key_default',
    };
  }
  return {
    tags: [...ALL_NATURAL_VOICE_TAGS],
    source: 'all',
  };
}

/** Validates optional `naturalVoiceTags` array (omitted -> all 4, [] -> pauses only, duplicates deduped). */
export function validateNaturalVoiceTags(
  raw: unknown,
): { ok: true; tags: NaturalVoiceTag[] } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, tags: [...ALL_NATURAL_VOICE_TAGS] };
  }
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: `Field "naturalVoiceTags" must be an array of allowed values: ${ALL_NATURAL_VOICE_TAGS.join(', ')}.`,
    };
  }
  const seen = new Set<NaturalVoiceTag>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      return {
        ok: false,
        error: `Invalid entry in "naturalVoiceTags". Allowed values: ${ALL_NATURAL_VOICE_TAGS.join(', ')}.`,
      };
    }
    const normalized = item.trim().toLowerCase();
    if (!ALLOWED_TAG_SET.has(normalized)) {
      return {
        ok: false,
        error: `Unknown tag "${item}" in "naturalVoiceTags". Allowed values: ${ALL_NATURAL_VOICE_TAGS.join(', ')}.`,
      };
    }
    seen.add(normalized as NaturalVoiceTag);
  }
  return { ok: true, tags: ALL_NATURAL_VOICE_TAGS.filter((t) => seen.has(t)) };
}

/** Characters billed for a natural-voice directing call (same as web /api/tts/naturalize). */
export function naturalizeBillableChars(segments: string[]): number {
  return segments.reduce((acc, s) => acc + s.length, 0);
}

export interface NaturalizeRequest {
  segments: string[];
  language: string;
}

export function validateNaturalizeRequest(
  body: unknown,
): { ok: true; data: NaturalizeRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request payload.' };
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.segments) || b.segments.length === 0) {
    return { ok: false, error: 'Please provide at least one segment.' };
  }
  if (b.segments.length > NATURALIZE_MAX_SEGMENTS) {
    return { ok: false, error: `Maximum ${NATURALIZE_MAX_SEGMENTS} segments per request.` };
  }
  if (!b.segments.every((s) => typeof s === 'string' && s.trim().length > 0)) {
    return { ok: false, error: 'Every segment must contain text.' };
  }
  const language = typeof b.language === 'string' ? b.language.slice(0, 16) : 'auto';
  return { ok: true, data: { segments: (b.segments as string[]).map((s) => s.trim()), language } };
}

const compact = (s: string) => spokenText(s).replace(/\s+/g, '');

/**
 * Uses the model's text only if a listener would hear exactly the same words.
 * Strips any vocal tag not in `allowedTags` before verifying words.
 * Anything else (reworded text, invented tags) falls back to the user's original
 * (with disallowed vocal tags stripped). Pauses are rewritten in the Thai form and capped at 1 s.
 */
export function acceptNaturalized(
  original: string,
  proposed: string,
  allowedTags: readonly NaturalVoiceTag[] = ALL_NATURAL_VOICE_TAGS,
): string {
  const safeOriginal = stripDisallowedVocalTags(original, allowedTags);
  const stripped = stripDisallowedVocalTags(String(proposed ?? ''), allowedTags);
  const cleaned = clampAutoPauses(stripped).trim();
  if (!cleaned || compact(cleaned) !== compact(original)) return safeOriginal;
  return cleaned;
}

const TAG_HINTS: Record<NaturalVoiceTag, string> = {
  breath: '<breath> before a long clause or emotional turn',
  laugh: '<laugh> only for real amusement',
  sigh: '<sigh> for release',
  gasp: '<gasp> for surprise',
};

export function naturalizeInstruction(
  languageLabel: string | null,
  allowedTags: readonly NaturalVoiceTag[] = ALL_NATURAL_VOICE_TAGS,
): string {
  const allowed = ALL_NATURAL_VOICE_TAGS.filter((t) => allowedTags.includes(t));
  const forbidden = ALL_NATURAL_VOICE_TAGS.filter((t) => !allowed.includes(t));

  let tagRules: string[];
  if (allowed.length === 0) {
    tagRules = [
      'Allowed tags: ONLY pauses written exactly as [พัก N วิ] where N is seconds.',
      'All vocal tags (<breath>, <sigh>, <laugh>, <gasp>) are FORBIDDEN — do NOT insert any vocal tags.',
    ];
  } else if (forbidden.length > 0) {
    const allowedList = allowed.map((t) => `<${t}>`).join(', ');
    const forbiddenList = forbidden.map((t) => `<${t}>`).join(', ');
    const hints = allowed.map((t) => TAG_HINTS[t]).join(', ');
    tagRules = [
      `Allowed tags ONLY: ${allowedList}, and pauses written exactly as [พัก N วิ] where N is seconds.`,
      `FORBIDDEN vocal tags (NEVER use these): ${forbiddenList}. Every vocal tag not in the allowed list is forbidden.`,
      `Use allowed vocal tags sparingly where a real narrator would: ${hints}. At most 1–2 vocal tags per sentence.`,
    ];
  } else {
    tagRules = [
      'Allowed tags only: <breath>, <laugh>, <sigh>, <gasp>, and pauses written exactly as [พัก N วิ] where N is seconds.',
      'Use tags sparingly where a real narrator would: <breath> before a long clause or emotional turn, <laugh> only for real amusement, <sigh> for release, <gasp> for surprise. At most 1–2 vocal tags per sentence.',
    ];
  }

  return [
    'You are a voice director preparing scripts for Gemini expressive TTS.',
    'For each input segment, return the SAME text with natural delivery tags inserted. Never add, remove, translate, reorder or respell any word or punctuation.',
    ...tagRules,
    `Pauses: put [พัก N วิ] only where a short beat helps (between ideas, before a punchline). Use 0.3 to ${MAX_AUTO_PAUSE_SEC} seconds; short-form video pacing, never longer than ${MAX_AUTO_PAUSE_SEC} second.`,
    'Keep any allowed tags the user already wrote.',
    'Return exactly one output string per input segment, in the same order.',
    languageLabel ? `Script language: ${languageLabel}.` : 'Keep the language of the input.',
  ].join('\n');
}
