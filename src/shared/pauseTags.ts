/**
 * Pause tags inside a script segment.
 *
 * The script box shows the Thai form `[พัก 0.8 วิ]`. Gemini TTS honors `[pause 0.8s]`
 * accurately and never reads it aloud (measured 2026-12-14), so the server converts
 * every pause tag to that form before the call. Gemini bills the silence as audio, so
 * each pause is capped and billed (see docs/manual/credits.md).
 */

/** Longest pause one tag may ask for. */
export const MAX_PAUSE_SEC = 3;
/** Longest pause the "เพิ่มเสียงธรรมชาติ" button may insert. */
export const MAX_AUTO_PAUSE_SEC = 1;
/** Billing: one second of pause costs the same as this many characters (≈ 10 chars/sec of speech). */
export const PAUSE_BILL_CHARS_PER_SEC = 10;

const NUM = '(\\d+(?:\\.\\d+)?)';
const THAI = `\\[\\s*พัก\\s*${NUM}\\s*(?:วิ(?:นาที)?)?\\s*\\]`;
const ENGLISH = `\\[\\s*pause\\s*${NUM}\\s*s(?:ec(?:ond)?s?)?\\s*\\]`;
const PAUSE_SOURCE = `${THAI}|${ENGLISH}`;

const pauseRe = () => new RegExp(PAUSE_SOURCE, 'gi');
const VOCAL_TAG_RE = /<(?:breath|laugh|sigh|gasp)>|\|(?:mhm|yeah)\|/gi;
const VOCAL_TAG_TEST_RE = /<(?:breath|laugh|sigh|gasp)>|\|(?:mhm|yeah)\|/i;
const ANGLE_VOCAL_TAG_RE = /<(breath|laugh|sigh|gasp)>/gi;

export const ALL_NATURAL_VOICE_TAGS = ['breath', 'sigh', 'laugh', 'gasp'] as const;
export type NaturalVoiceTag = (typeof ALL_NATURAL_VOICE_TAGS)[number];

/** True when the script already contains any natural vocal tag or pause tag. */
export function hasNaturalVoiceTags(text: string): boolean {
  return pauseRe().test(text) || VOCAL_TAG_TEST_RE.test(text);
}

/**
 * Strips any angle-bracket vocal tag (`<breath>`, `<sigh>`, `<laugh>`, `<gasp>`) not in
 * `allowedTags`, while leaving backchannel markers (`|mhm|`, `|yeah|`), words, line breaks,
 * and pause tags untouched.
 */
export function stripDisallowedVocalTags(
  text: string,
  allowedTags: readonly NaturalVoiceTag[] = ALL_NATURAL_VOICE_TAGS,
): string {
  const allowed = new Set<string>(allowedTags);
  let removed = false;
  const stripped = text.replace(ANGLE_VOCAL_TAG_RE, (match, name: string) => {
    if (allowed.has(name.toLowerCase())) return match;
    removed = true;
    return '';
  });
  if (!removed) return text;
  return stripped
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n');
}

function round1(sec: number): number {
  return Math.round(sec * 10) / 10;
}

function capped(raw: string, max = MAX_PAUSE_SEC): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(max, n);
}

function secondsOf(match: RegExpExecArray | string[]): number {
  return capped(match[1] ?? match[2] ?? '0');
}

/** `[พัก 0.8 วิ]`, rounded to 0.1 s and capped. */
export function formatPauseTag(sec: number): string {
  return `[พัก ${round1(Math.min(MAX_PAUSE_SEC, Math.max(0, sec)))} วิ]`;
}

/** Text sent to Gemini: every pause tag becomes `[pause Xs]` (capped); zero pauses are dropped. */
export function toModelPauseTags(text: string): string {
  return text
    .replace(new RegExp(`\\s*(?:${PAUSE_SOURCE})`, 'gi'), (whole, a, b) => {
      const sec = round1(capped(a ?? b ?? '0'));
      if (sec <= 0) return '';
      const lead = /^\s/.test(whole) ? ' ' : '';
      return `${lead}[pause ${sec}s]`;
    });
}

/** Total seconds of pause written in the text (each tag capped). */
export function pauseSeconds(text: string): number {
  let total = 0;
  for (const m of text.matchAll(pauseRe())) total += secondsOf(m);
  return Math.round(total * 100) / 100;
}

/** The words a listener hears: no pause or vocal tags, single spaces. */
export function spokenText(text: string): string {
  return text.replace(pauseRe(), ' ').replace(VOCAL_TAG_RE, ' ').replace(/\s+/g, ' ').trim();
}

/** Characters billed for one segment's text: text without pause tags + 10 chars per pause second. */
export function billableTextChars(text: string): number {
  const withoutTags = text.replace(pauseRe(), '');
  const pauseChars = Math.ceil(Math.round(pauseSeconds(text) * PAUSE_BILL_CHARS_PER_SEC * 1000) / 1000);
  return withoutTags.length + pauseChars;
}

/** Rewrites every pause tag in Thai form, capped at the auto-director limit (1 s). */
export function clampAutoPauses(text: string): string {
  return text.replace(pauseRe(), (_whole, a, b) => {
    const sec = capped(a ?? b ?? '0', MAX_AUTO_PAUSE_SEC);
    return sec > 0 ? formatPauseTag(sec) : '';
  });
}

export type ScriptPiece = { text: string } | { pauseSec: number };

/** Splits a segment's text at pause tags: text pieces and (capped) pause seconds, in order. */
export function splitByPauses(text: string): ScriptPiece[] {
  const out: ScriptPiece[] = [];
  let last = 0;
  for (const m of text.matchAll(pauseRe())) {
    const before = text.slice(last, m.index);
    if (before.trim()) out.push({ text: before });
    const sec = secondsOf(m);
    if (sec > 0) out.push({ pauseSec: sec });
    last = (m.index ?? 0) + m[0].length;
  }
  const rest = text.slice(last);
  if (rest.trim()) out.push({ text: rest });
  return out;
}
