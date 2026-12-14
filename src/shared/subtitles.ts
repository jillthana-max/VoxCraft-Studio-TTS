/**
 * Subtitles (SRT) and duration estimates for generated speech.
 *
 * The server reports where each segment sits in the final audio (after edge silence
 * is trimmed). Inside a segment, times are shared out by character count, and pause
 * tags take their own seconds, so a cue inside a long segment is close, not exact.
 */
import { pauseSeconds, spokenText, splitByPauses } from './pauseTags.ts';

export interface TimeRange {
  startSec: number;
  endSec: number;
}

export interface TimedText extends TimeRange {
  text: string;
  /** Quiet gaps measured in this segment's audio (final-audio seconds). */
  silences?: TimeRange[];
}

export interface SubtitleCue {
  text: string;
  startSec: number;
  endSec: number;
}

/** Thai speech from Gemini runs ≈ 13 characters a second; history refines this per user. */
export const DEFAULT_CHARS_PER_SEC = 13;
const MIN_CPS = 6;
const MAX_CPS = 25;
export const DEFAULT_CUE_CHARS = 42;

const ms = (v: number) => Math.round(v * 1000) / 1000;

/** Splits spoken text into cue lines: sentence ends always break, long sentences break at spaces. */
function splitCueText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
    let line = '';
    for (const word of sentence.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > maxChars) {
        out.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** A line break further than this from any silence keeps its estimated time. */
const MAX_SNAP_SEC = 1.5;

/**
 * Cues for one segment whose silences are known: words are spread over speaking time
 * only, and each line break moves to the nearest silence edge, one break at a time
 * (each snap re-anchors the estimate for the next one). Real pauses and breaths are
 * longer than their tags, so character counts alone drift by a second or more.
 */
function alignedCues(lines: string[], seg: TimedText): SubtitleCue[] {
  const gaps = [...(seg.silences ?? [])]
    .filter((g) => g.endSec > g.startSec)
    .sort((a, b) => a.startSec - b.startSec);
  const lead = gaps.find((g) => g.startSec <= seg.startSec + 0.01);
  const tail = [...gaps].reverse().find((g) => g.endSec >= seg.endSec - 0.01);
  const speechStart = lead ? lead.endSec : seg.startSec;
  const speechEnd = tail && tail !== lead ? tail.startSec : seg.endSec;

  const speechBetween = (a: number, b: number): number => {
    let total = Math.max(0, b - a);
    for (const g of gaps) total -= Math.max(0, Math.min(b, g.endSec) - Math.max(a, g.startSec));
    return Math.max(0, total);
  };
  const advance = (from: number, amount: number): number => {
    let t = from;
    let left = amount;
    for (const g of gaps) {
      if (g.endSec <= t) continue;
      if (g.startSec > t) {
        const span = g.startSec - t;
        if (left <= span) return t + left;
        left -= span;
      }
      t = Math.max(t, g.endSec);
    }
    return Math.min(speechEnd, t + left);
  };

  const cues: SubtitleCue[] = [];
  let remainingChars = lines.reduce((a, l) => a + l.length, 0);
  let cursor = speechStart;
  lines.forEach((line, k) => {
    const startSec = cursor;
    if (k === lines.length - 1) {
      cues.push({ text: line, startSec: ms(startSec), endSec: ms(Math.max(startSec, speechEnd)) });
      return;
    }
    const est = advance(cursor, (speechBetween(cursor, speechEnd) * line.length) / Math.max(1, remainingChars));
    remainingChars -= line.length;
    let best: TimeRange | null = null;
    let bestDist = Infinity;
    for (const g of gaps) {
      if (g.startSec <= cursor + 0.05 || g.endSec >= speechEnd) continue;
      const dist = est < g.startSec ? g.startSec - est : est > g.endSec ? est - g.endSec : 0;
      if (dist < bestDist) {
        best = g;
        bestDist = dist;
      }
    }
    if (best && bestDist <= MAX_SNAP_SEC) {
      cues.push({ text: line, startSec: ms(startSec), endSec: ms(best.startSec) });
      cursor = best.endSec;
    } else {
      cues.push({ text: line, startSec: ms(startSec), endSec: ms(est) });
      cursor = est;
    }
  });
  return cues;
}

export function buildCues(timeline: TimedText[], opts: { maxChars?: number } = {}): SubtitleCue[] {
  const maxChars = opts.maxChars ?? DEFAULT_CUE_CHARS;
  const cues: SubtitleCue[] = [];
  for (const seg of timeline) {
    if (seg.silences?.length) {
      const lines = splitByPauses(seg.text).flatMap((p) =>
        'text' in p ? splitCueText(spokenText(p.text), maxChars) : [],
      );
      if (lines.length) cues.push(...alignedCues(lines, seg));
      continue;
    }
    const pieces = splitByPauses(seg.text).map((p) =>
      'text' in p ? { lines: splitCueText(spokenText(p.text), maxChars) } : p,
    );
    const totalChars = pieces.reduce(
      (acc, p) => acc + ('lines' in p ? p.lines.reduce((a, l) => a + l.length, 0) : 0),
      0,
    );
    if (totalChars === 0) continue;
    const duration = Math.max(0, seg.endSec - seg.startSec);
    const pauseTotal = pieces.reduce((acc, p) => acc + ('pauseSec' in p ? p.pauseSec : 0), 0);
    // If pauses claim more than the clip, give them half and the words the other half
    const pauseScale = pauseTotal >= duration && pauseTotal > 0 ? (duration * 0.5) / pauseTotal : 1;
    const speech = duration - pauseTotal * pauseScale;

    let t = seg.startSec;
    const segCues: SubtitleCue[] = [];
    for (const p of pieces) {
      if ('pauseSec' in p) {
        t += p.pauseSec * pauseScale;
        continue;
      }
      for (const line of p.lines) {
        const end = t + (speech * line.length) / totalChars;
        segCues.push({ text: line, startSec: ms(t), endSec: ms(end) });
        t = end;
      }
    }
    const lastPiece = pieces[pieces.length - 1];
    if (segCues.length && lastPiece && 'lines' in lastPiece) {
      segCues[segCues.length - 1].endSec = ms(seg.endSec);
    }
    cues.push(...segCues);
  }
  return cues;
}

export function formatSrtTime(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const rest = totalMs % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(rest, 3)}`;
}

export function toSrt(cues: SubtitleCue[]): string {
  return cues
    .map((c, i) => `${i + 1}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${c.text}\n`)
    .join('\n');
}

/** Seconds of audio a script should produce: spoken chars ÷ rate + pause tags + gaps between segments. */
export function estimateSpeechSec(
  segments: Array<{ text: string; pauseAfterMs?: number }>,
  charsPerSec = DEFAULT_CHARS_PER_SEC,
): number {
  const cps = Math.min(MAX_CPS, Math.max(MIN_CPS, charsPerSec));
  let total = 0;
  segments.forEach((seg, i) => {
    total += spokenText(seg.text).length / cps + pauseSeconds(seg.text);
    if (i < segments.length - 1) total += Math.max(0, seg.pauseAfterMs ?? 0) / 1000;
  });
  return Math.round(total * 10) / 10;
}

/** Characters per second measured from earlier results of this user; default when there are none. */
export function calibrateCharsPerSec(samples: Array<{ text: string; durationSec: number }>): number {
  let chars = 0;
  let sec = 0;
  for (const s of samples) {
    const spoken = spokenText(s.text).length;
    const speechSec = s.durationSec - pauseSeconds(s.text);
    if (spoken < 10 || speechSec < 1) continue;
    chars += spoken;
    sec += speechSec;
  }
  if (sec <= 0) return DEFAULT_CHARS_PER_SEC;
  return Math.round(Math.min(MAX_CPS, Math.max(MIN_CPS, chars / sec)) * 10) / 10;
}

/** SRT for a finished recording: exact segment times when known, else the whole text over the whole clip. */
export function srtForRecord(rec: {
  durationSec: number;
  segments: Array<{ text: string }>;
  timeline?: TimedText[];
}): string {
  const timeline = rec.timeline?.length
    ? rec.timeline
    : [{ text: rec.segments.map((s) => s.text.trim()).filter(Boolean).join(' '), startSec: 0, endSec: rec.durationSec }];
  return toSrt(buildCues(timeline));
}
