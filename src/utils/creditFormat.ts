import { billableTextChars } from '../shared/pauseTags';

/** Pure credit display helpers (no Firebase import, so they load in node tests). */
export function formatCredits(n: number): string {
  return `${Math.round(n).toLocaleString('en-US')} เครดิต`;
}

/** Longest script part the "ทดลองฟังช่วงแรก" button sends, in billed characters (≈ 11 s of Thai speech). */
export const PREVIEW_MAX_CHARS = 150;

const TAG = String.raw`\[[^\[\]\n]{1,40}\]|<[a-z]{1,12}>|\|[a-z]{1,8}\|`;

/**
 * Start of the script for the cheap preview: at most `max` billed characters, ending at a
 * sentence, else a space, else a word. Tags stay whole, and a tag left at the end is dropped.
 */
export function previewSnippet(text: string, max = PREVIEW_MAX_CHARS): string {
  const t = (text ?? '').trim();
  if (billableTextChars(t) <= max) return t;

  // Longest start that fits, moving over a tag in one step
  let end = 0;
  let billed = 0;
  for (const [token] of t.matchAll(new RegExp(`${TAG}|[\\s\\S]`, 'gi'))) {
    billed += billableTextChars(token);
    if (billed > max) break;
    end += token.length;
  }

  // Tags are blanked (same length), so a cut can never land inside one
  const plain = t.replace(new RegExp(TAG, 'gi'), (tag) => '_'.repeat(tag.length));
  const lastBreak = (re: RegExp, min: number): number => {
    let best = 0;
    for (const m of plain.matchAll(re)) {
      const at = m.index + m[0].length;
      if (at > end) break;
      if (at >= min) best = at;
    }
    return best;
  };
  const cut =
    lastBreak(/[.!?…]+(?=\s)|[。！？]|(?=\n)/g, end * 0.66) ||
    lastBreak(/(?=\s)/g, end * 0.5) ||
    lastWordEnd(plain, end) ||
    end;
  return t.slice(0, cut).replace(new RegExp(`(?:\\s*(?:${TAG}))+\\s*$`, 'i'), '').trim();
}

/** Thai has no spaces between words, so ask the browser where they end. */
function lastWordEnd(text: string, end: number): number {
  if (typeof Intl === 'undefined' || !('Segmenter' in Intl)) return 0;
  let best = 0;
  for (const { index } of new Intl.Segmenter('th', { granularity: 'word' }).segment(text)) {
    if (index > end) break;
    best = index;
  }
  return best;
}
