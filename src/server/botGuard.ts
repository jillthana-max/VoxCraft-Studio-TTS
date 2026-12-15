/**
 * Bot cost guards: request fingerprints (to reuse identical results), sharing of
 * identical in-flight work, and daily / monthly usage caps.
 */
import crypto from 'node:crypto';
import { ALL_NATURAL_VOICE_TAGS, type NaturalVoiceTag } from '../shared/pauseTags.ts';
import type { BotUsageLedger } from './botArchiveUtils.ts';
import type { BotSpeakInput } from './botMcp.ts';

function sha256(prefix: string, value: unknown): string {
  return `${prefix}_${crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')}`;
}

/** Same fingerprint ⇔ the generated audio would be requested with exactly the same inputs. */
export function buildSpeakFingerprint(input: BotSpeakInput, scopeUid?: string): string {
  const fields: unknown[] = [
    input.text,
    input.voice,
    input.language,
    input.emotion,
    input.style,
    input.speed,
    input.model,
    input.ultraHuman,
    input.format,
  ];
  if (scopeUid) fields.push(scopeUid);
  return sha256('speak', fields);
}

export function buildDirectFingerprint(
  input: {
    segments: string[];
    language: string;
    naturalVoiceTags?: readonly NaturalVoiceTag[];
  },
  scopeUid?: string,
): string {
  // v2 prefix avoids colliding with legacy segment-splitting directCache entries
  const fields: unknown[] = [input.segments, input.language];
  if (input.naturalVoiceTags !== undefined) {
    const canonicalTags = ALL_NATURAL_VOICE_TAGS.filter((t) => input.naturalVoiceTags!.includes(t));
    if (canonicalTags.length < ALL_NATURAL_VOICE_TAGS.length) {
      fields.push(canonicalTags);
    }
  }
  if (scopeUid) fields.push(scopeUid);
  return sha256('direct2', fields);
}

/** Identical work started while the first copy is still running shares that copy's result. */
export function createInFlightDeduper<T>() {
  const running = new Map<string, Promise<T>>();
  return {
    async run(key: string, work: () => Promise<T>): Promise<{ value: T; shared: boolean }> {
      const existing = running.get(key);
      if (existing) return { value: await existing, shared: true };
      const promise = work();
      running.set(key, promise);
      try {
        return { value: await promise, shared: false };
      } finally {
        running.delete(key);
      }
    },
  };
}

export interface BotLimits {
  dailySpeakCalls: number;
  dailyDirectCalls: number;
  dailyCostThb: number;
  monthlyCostThb: number;
}

export const DEFAULT_BOT_LIMITS: BotLimits = {
  dailySpeakCalls: 300,
  dailyDirectCalls: 300,
  dailyCostThb: 100,
  monthlyCostThb: 1500,
};

/** Default per-key (and per-owner-uid) daily request cap for paying personal API keys (SEC-002). */
export const DEFAULT_API_KEY_DAILY_SPEAK_LIMIT = 500;

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function parsePersonalKeyDailyLimit(env: NodeJS.ProcessEnv): number {
  return Math.floor(positiveNumber(env.API_KEY_LIMIT_DAILY_SPEAK, DEFAULT_API_KEY_DAILY_SPEAK_LIMIT));
}

export function parseBotLimits(env: NodeJS.ProcessEnv): BotLimits {
  return {
    dailySpeakCalls: positiveNumber(env.BOT_LIMIT_DAILY_SPEAK, DEFAULT_BOT_LIMITS.dailySpeakCalls),
    dailyDirectCalls: positiveNumber(env.BOT_LIMIT_DAILY_DIRECT, DEFAULT_BOT_LIMITS.dailyDirectCalls),
    dailyCostThb: positiveNumber(env.BOT_LIMIT_DAILY_THB, DEFAULT_BOT_LIMITS.dailyCostThb),
    monthlyCostThb: positiveNumber(env.BOT_LIMIT_MONTHLY_THB, DEFAULT_BOT_LIMITS.monthlyCostThb),
  };
}

export type BotLimitCode =
  | 'BOT_DAILY_SPEAK_LIMIT'
  | 'BOT_DAILY_DIRECT_LIMIT'
  | 'BOT_DAILY_COST_LIMIT'
  | 'BOT_MONTHLY_COST_LIMIT';

export type BotLimitCheck = { allowed: true } | { allowed: false; code: BotLimitCode; message: string };

/** `ledger` must already be normalized to the current day/month. */
export function checkBotLimits(
  ledger: Pick<BotUsageLedger, 'daySpeakCalls' | 'dayDirectCalls' | 'dayCostThb' | 'monthCostThb'>,
  limits: BotLimits,
  kind: 'speak' | 'direct',
): BotLimitCheck {
  if (ledger.monthCostThb >= limits.monthlyCostThb) {
    return {
      allowed: false,
      code: 'BOT_MONTHLY_COST_LIMIT',
      message: `Monthly bot spending cap reached (฿${limits.monthlyCostThb}). Resets next month.`,
    };
  }
  if (ledger.dayCostThb >= limits.dailyCostThb) {
    return {
      allowed: false,
      code: 'BOT_DAILY_COST_LIMIT',
      message: `Daily bot spending cap reached (฿${limits.dailyCostThb}). Resets at midnight Thai time.`,
    };
  }
  if (kind === 'speak' && ledger.daySpeakCalls >= limits.dailySpeakCalls) {
    return {
      allowed: false,
      code: 'BOT_DAILY_SPEAK_LIMIT',
      message: `Daily speech limit reached (${limits.dailySpeakCalls}). Resets at midnight Thai time.`,
    };
  }
  if (kind === 'direct' && ledger.dayDirectCalls >= limits.dailyDirectCalls) {
    return {
      allowed: false,
      code: 'BOT_DAILY_DIRECT_LIMIT',
      message: `Daily script-direction limit reached (${limits.dailyDirectCalls}). Resets at midnight Thai time.`,
    };
  }
  return { allowed: true };
}
