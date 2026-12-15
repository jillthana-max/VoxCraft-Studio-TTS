/**
 * Pure server-side authentication, allowlist, Bot API key verification, and rate-limiting helpers.
 * Protects paid Gemini API routes so only verified, authorized users or trusted bots can consume billing.
 */
import crypto from 'node:crypto';

export const MIN_BOT_API_KEY_LENGTH = 16;

function addEmails(target: Set<string>, rawEnv?: string): void {
  if (!rawEnv || typeof rawEnv !== 'string') return;
  for (const part of rawEnv.split(/[,;\n\r]+/)) {
    const email = part.trim().toLowerCase();
    if (email && email.includes('@')) {
      target.add(email);
    }
  }
}

/** Comma/semicolon/newline separated env value → lower-case email set. */
export function parseEmailList(rawEnv?: string): Set<string> {
  const list = new Set<string>();
  addEmails(list, rawEnv);
  return list;
}

export type StudioRole = 'owner' | 'trusted' | 'user';

export function parsePublicSignup(raw?: string): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'true' || v === '1';
}

/**
 * owner = OWNER_EMAILS, trusted = ALLOWED_EMAILS, user = USER_EMAILS (beta testers, even while
 * sign-up is off) or any other verified Google account when public sign-up is on.
 * null = not allowed in (fails closed).
 */
export function resolveRole(
  identity: VerifiedTokenIdentity,
  owners: Set<string>,
  trusted: Set<string>,
  betaUsers: Set<string>,
  publicSignup: boolean,
): StudioRole | null {
  if (identity.email_verified !== true || typeof identity.email !== 'string') return null;
  const email = identity.email.trim().toLowerCase();
  if (!email) return null;
  if (owners.has(email)) return 'owner';
  if (trusted.has(email)) return 'trusted';
  if (betaUsers.has(email)) return 'user';
  return publicSignup ? 'user' : null;
}

export function extractBearerToken(authHeader?: string | string[]): string | null {
  if (!authHeader) return null;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof raw !== 'string') return null;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function extractBotApiKey(headers: {
  'x-bot-api-key'?: string | string[];
  'x-api-key'?: string | string[];
  authorization?: string | string[];
}): string | null {
  const direct = headers['x-bot-api-key'] ?? headers['x-api-key'];
  if (direct) {
    const val = Array.isArray(direct) ? direct[0] : direct;
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return extractBearerToken(headers.authorization);
}

/**
 * Constant-time Bot API key verification using SHA-256 digests so key length cannot leak via timing.
 * Fails closed whenever BOT_API_KEY is missing or shorter than 16 characters.
 */
export function verifyBotApiKey(
  providedKey: string | null | undefined,
  configuredKey: string | null | undefined,
): boolean {
  if (typeof providedKey !== 'string' || typeof configuredKey !== 'string') {
    return false;
  }
  const cleanConfigured = configuredKey.trim();
  const cleanProvided = providedKey.trim();
  if (cleanConfigured.length < MIN_BOT_API_KEY_LENGTH || cleanProvided.length < MIN_BOT_API_KEY_LENGTH) {
    return false;
  }
  const a = crypto.createHash('sha256').update(cleanProvided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(cleanConfigured, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export interface VerifiedTokenIdentity {
  email?: string;
  email_verified?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function createSlidingWindowLimiter(opts: {
  windowMs: number;
  maxRequests: number;
}) {
  const windowMs = Math.max(1000, opts.windowMs);
  const maxRequests = Math.max(1, opts.maxRequests);
  const hits = new Map<string, number[]>();

  function pruneOldKeys(now: number) {
    if (hits.size < 250) return;
    for (const [k, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) hits.delete(k);
      else hits.set(k, fresh);
    }
  }

  return {
    peek(key: string, now = Date.now()): RateLimitResult {
      pruneOldKeys(now);
      const list = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (list.length >= maxRequests) {
        const oldest = list[0];
        const retryAfterMs = Math.max(1000, windowMs - (now - oldest));
        hits.set(key, list);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - list.length),
        retryAfterSec: 0,
      };
    },

    check(key: string, now = Date.now(), cost = 1): RateLimitResult {
      pruneOldKeys(now);
      const safeCost = Math.max(1, Math.floor(cost));
      const list = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (list.length + safeCost > maxRequests) {
        const oldest = list[0] ?? now;
        const retryAfterMs = Math.max(1000, windowMs - (now - oldest));
        hits.set(key, list);
        return {
          allowed: false,
          remaining: Math.max(0, maxRequests - list.length),
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }
      for (let i = 0; i < safeCost; i++) list.push(now);
      hits.set(key, list);
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - list.length),
        retryAfterSec: 0,
      };
    },
  };
}
