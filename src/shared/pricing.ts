/**
 * Credit pricing shared by server (charging) and client (price labels).
 * 1 THB = 100 credits; credits are always integers. Default prices = Google cost × 4.
 */
import { DEFAULT_USD_TO_THB, getModelRate } from './costUtils.ts';

export const CREDITS_PER_THB = 100;

export type PaidFeature = 'speak' | 'direct' | 'transcribe' | 'clone' | 'design';

export interface PricingTable {
  multiplier: number;
  minCharge: number;
  maxChars: number;
  maxTranscribeSec: number;
  ttsPer100Chars: Record<string, number>;
  directPer100Chars: number;
  transcribePerMinute: number;
  clone: number;
  design: number;
}

export interface CreditPack {
  id: string;
  thb: number;
  credits: number;
}

/** Assumptions behind the defaults: speech 10 chars/sec, 32 audio tokens/sec, text chars/3 tokens. */
const CHARS_PER_SEC = 10;
const AUDIO_TOKENS_PER_SEC = 32;
/** 32 kbps lower bound used to bill audio length when the declared duration is too short. */
const MIN_AUDIO_BYTES_PER_SEC = 4000;

export function ttsCostPer100CharsUsd(model: string): number {
  const rate = getModelRate(model);
  const inputTokens = Math.ceil(100 / 3);
  const outputTokens = (100 / CHARS_PER_SEC) * AUDIO_TOKENS_PER_SEC;
  return (inputTokens / 1e6) * rate.inputUsdPer1M + (outputTokens / 1e6) * rate.outputUsdPer1M;
}

export const DEFAULT_PRICING: PricingTable = {
  multiplier: 4,
  minCharge: 10,
  maxChars: 5000,
  maxTranscribeSec: 600,
  ttsPer100Chars: {
    'gemini-3.8-flash-tts': 40,
    'gemini-3.8-flash-lite-tts': 27,
    'gemini-2.5-flash-preview-tts': 45,
    'gemini-2.5-pro-preview-tts': 89,
  },
  directPer100Chars: 7,
  transcribePerMinute: 20,
  clone: 1000,
  design: 500,
};

export const DEFAULT_PACKS: CreditPack[] = [
  { id: 'p100', thb: 100, credits: 10000 },
  { id: 'p300', thb: 300, credits: 31500 },
  { id: 'p500', thb: 500, credits: 55000 },
  { id: 'p1000', thb: 1000, credits: 115000 },
];

export type PricingErrorCode = 'UNKNOWN_MODEL' | 'TEXT_TOO_LONG' | 'EMPTY_TEXT' | 'AUDIO_TOO_LONG';

export class PricingError extends Error {
  constructor(public code: PricingErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'PricingError';
  }
}

function checkChars(t: PricingTable, chars: number) {
  if (!Number.isFinite(chars) || chars <= 0) throw new PricingError('EMPTY_TEXT', 'Text is empty.');
  if (chars > t.maxChars) throw new PricingError('TEXT_TOO_LONG', `Text is longer than ${t.maxChars} characters.`);
}

function atLeastMin(t: PricingTable, credits: number): number {
  return Math.max(t.minCharge, Math.ceil(credits));
}

export function quoteSpeak(t: PricingTable, model: string, chars: number): number {
  const rate = t.ttsPer100Chars[model];
  if (typeof rate !== 'number') throw new PricingError('UNKNOWN_MODEL', `Unknown model: ${model}`);
  checkChars(t, chars);
  return atLeastMin(t, (chars * rate) / 100);
}

export function quoteDirect(t: PricingTable, chars: number): number {
  checkChars(t, chars);
  return atLeastMin(t, (chars * t.directPer100Chars) / 100);
}

export function quoteTranscribe(
  t: PricingTable,
  declaredSec: number,
  audioBytes: number,
): { credits: number; billedSec: number } {
  const declared = Number.isFinite(declaredSec) && declaredSec > 0 ? declaredSec : 0;
  const byBytes = Math.max(0, audioBytes) / MIN_AUDIO_BYTES_PER_SEC;
  const billedSec = Math.max(declared, byBytes);
  if (billedSec > t.maxTranscribeSec) {
    throw new PricingError('AUDIO_TOO_LONG', `Audio is longer than ${t.maxTranscribeSec} seconds.`);
  }
  return { credits: atLeastMin(t, (billedSec / 60) * t.transcribePerMinute), billedSec };
}

export function quoteVoiceCreation(t: PricingTable, kind: 'clone' | 'design'): number {
  return atLeastMin(t, kind === 'clone' ? t.clone : t.design);
}

const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const inRange = (v: unknown, lo: number, hi: number) => isPosInt(v) && v >= lo && v <= hi;

export function validatePricingTable(
  input: unknown,
): { ok: true; table: PricingTable } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Pricing must be an object.' };
  const i = input as Record<string, unknown>;
  if (typeof i.multiplier !== 'number' || !Number.isFinite(i.multiplier) || i.multiplier <= 0) {
    return { ok: false, error: 'multiplier must be a positive number.' };
  }
  for (const k of ['minCharge', 'directPer100Chars', 'transcribePerMinute', 'clone', 'design'] as const) {
    if (!isPosInt(i[k])) return { ok: false, error: `${k} must be a whole number ≥ 1.` };
  }
  if (!inRange(i.maxChars, 1, 20000)) return { ok: false, error: 'maxChars must be 1–20000.' };
  if (!inRange(i.maxTranscribeSec, 1, 1800)) return { ok: false, error: 'maxTranscribeSec must be 1–1800.' };
  const tts = i.ttsPer100Chars;
  if (!tts || typeof tts !== 'object' || Array.isArray(tts)) return { ok: false, error: 'ttsPer100Chars must be an object.' };
  const ttsOut: Record<string, number> = {};
  for (const [model, price] of Object.entries(tts as Record<string, unknown>)) {
    if (!/^[a-z0-9.-]{1,64}$/.test(model)) return { ok: false, error: `Bad model id: ${model}` };
    if (!isPosInt(price)) return { ok: false, error: `Price for ${model} must be a whole number ≥ 1.` };
    ttsOut[model] = price;
  }
  if (Object.keys(ttsOut).length === 0) return { ok: false, error: 'At least one TTS model price is required.' };
  return {
    ok: true,
    table: {
      multiplier: i.multiplier,
      minCharge: i.minCharge as number,
      maxChars: i.maxChars as number,
      maxTranscribeSec: i.maxTranscribeSec as number,
      ttsPer100Chars: ttsOut,
      directPer100Chars: i.directPer100Chars as number,
      transcribePerMinute: i.transcribePerMinute as number,
      clone: i.clone as number,
      design: i.design as number,
    },
  };
}

export function validatePacks(input: unknown): { ok: true; packs: CreditPack[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) {
    return { ok: false, error: 'Packs must be a list of 1–8 items.' };
  }
  const seen = new Set<string>();
  const packs: CreditPack[] = [];
  for (const p of input) {
    const id = (p as CreditPack)?.id;
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(id)) return { ok: false, error: `Bad pack id: ${String(id)}` };
    if (seen.has(id)) return { ok: false, error: `Duplicate pack id: ${id}` };
    seen.add(id);
    const { thb, credits } = p as CreditPack;
    if (!isPosInt(thb) || !isPosInt(credits)) return { ok: false, error: `Pack ${id}: thb and credits must be whole numbers ≥ 1.` };
    packs.push({ id, thb, credits });
  }
  return { ok: true, packs };
}

/** Value shown next to prices in admin: Google cost in THB per 100 chars. */
export function ttsCostPer100CharsThb(model: string, usdToThb = DEFAULT_USD_TO_THB): number {
  return ttsCostPer100CharsUsd(model) * usdToThb;
}
