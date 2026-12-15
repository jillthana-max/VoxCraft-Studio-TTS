/**
 * "เพิ่มเสียงธรรมชาติ": adds vocal tags and short pauses inside each segment the user
 * wrote, without splitting or rewording (owner's design, 2026-12-14). Splitting into
 * many segments made the tone jump between Gemini calls, so this keeps one segment =
 * one call and only enriches the text.
 */
import { MAX_AUTO_PAUSE_SEC, clampAutoPauses, spokenText } from '../shared/pauseTags.ts';

export const NATURALIZE_MAX_SEGMENTS = 30;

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
 * Anything else (reworded text, invented tags) falls back to the user's original.
 * Pauses are rewritten in the Thai form and capped at 1 s.
 */
export function acceptNaturalized(original: string, proposed: string): string {
  const cleaned = clampAutoPauses(String(proposed ?? '')).trim();
  if (!cleaned || compact(cleaned) !== compact(original)) return original;
  return cleaned;
}

export function naturalizeInstruction(languageLabel: string | null): string {
  return [
    'You are a voice director preparing scripts for Gemini expressive TTS.',
    'For each input segment, return the SAME text with natural delivery tags inserted. Never add, remove, translate, reorder or respell any word or punctuation.',
    'Allowed tags only: <breath>, <laugh>, <sigh>, <gasp>, and pauses written exactly as [พัก N วิ] where N is seconds.',
    'Use tags sparingly where a real narrator would: <breath> before a long clause or emotional turn, <laugh> only for real amusement, <sigh> for release, <gasp> for surprise. At most 1–2 vocal tags per sentence.',
    `Pauses: put [พัก N วิ] only where a short beat helps (between ideas, before a punchline). Use 0.3 to ${MAX_AUTO_PAUSE_SEC} seconds; short-form video pacing, never longer than ${MAX_AUTO_PAUSE_SEC} second.`,
    'Keep any tags the user already wrote.',
    'Return exactly one output string per input segment, in the same order.',
    languageLabel ? `Script language: ${languageLabel}.` : 'Keep the language of the input.',
  ].join('\n');
}
