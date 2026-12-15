/**
 * Pre-auth flood guards (SEC-003) and post-auth large-body JSON parser routing (SEC-004).
 */
import type { Request, RequestHandler } from 'express';
import { createSlidingWindowLimiter } from './authGuard.ts';
import { bodyLimitFor, isLargeBodyPath } from './httpHardening.ts';

export const DEFAULT_PREAUTH_LIMIT_PER_MIN = 300;
export const DEFAULT_AUTH_FAIL_LIMIT_PER_MIN = 10;

export interface FloodGuardConfig {
  preAuthLimitPerMin: number;
  authFailLimitPerMin: number;
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number, max = 100_000): number {
  if (raw === undefined || raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, Math.floor(n));
}

export function parseFloodGuardConfig(
  env: Record<string, string | undefined> = process.env,
): FloodGuardConfig {
  return {
    preAuthLimitPerMin: parsePositiveIntEnv(env.PREAUTH_LIMIT_PER_MIN, DEFAULT_PREAUTH_LIMIT_PER_MIN),
    authFailLimitPerMin: parsePositiveIntEnv(env.AUTH_FAIL_LIMIT_PER_MIN, DEFAULT_AUTH_FAIL_LIMIT_PER_MIN),
  };
}

export interface PreAuthBlock {
  status: 429;
  retryAfterSec: number;
  code: 'RATE_LIMITED' | 'AUTH_RATE_LIMITED';
  error: string;
}

export interface PreAuthGuard {
  /** Check failed-auth cooldown and pre-auth per-IP sliding window before running any auth lookup. */
  checkIncoming(ip: string, now?: number): PreAuthBlock | null;
  /** Record a failed authentication attempt for this IP; returns a 429 block if threshold is exceeded. */
  recordAuthFailure(ip: string, now?: number): PreAuthBlock | null;
}

export function clientIpFromRequest(req: Pick<Request, 'ip' | 'socket'>): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createPreAuthGuard(opts?: {
  preAuthLimitPerMin?: number;
  authFailLimitPerMin?: number;
  windowMs?: number;
}): PreAuthGuard {
  const windowMs = opts?.windowMs ?? 60_000;
  const preAuthLimiter = createSlidingWindowLimiter({
    windowMs,
    maxRequests: opts?.preAuthLimitPerMin ?? DEFAULT_PREAUTH_LIMIT_PER_MIN,
  });
  const failedAuthLimiter = createSlidingWindowLimiter({
    windowMs,
    maxRequests: opts?.authFailLimitPerMin ?? DEFAULT_AUTH_FAIL_LIMIT_PER_MIN,
  });

  return {
    checkIncoming(ip: string, now = Date.now()): PreAuthBlock | null {
      const key = ip || 'unknown';
      const failStatus = failedAuthLimiter.peek(key, now);
      if (!failStatus.allowed) {
        return {
          status: 429,
          retryAfterSec: failStatus.retryAfterSec,
          code: 'AUTH_RATE_LIMITED',
          error: `Too many failed authentication attempts. Please wait ${failStatus.retryAfterSec}s.`,
        };
      }
      const preCheck = preAuthLimiter.check(key, now);
      if (!preCheck.allowed) {
        return {
          status: 429,
          retryAfterSec: preCheck.retryAfterSec,
          code: 'RATE_LIMITED',
          error: `Too many requests from this IP. Please wait ${preCheck.retryAfterSec}s.`,
        };
      }
      return null;
    },

    recordAuthFailure(ip: string, now = Date.now()): PreAuthBlock | null {
      const key = ip || 'unknown';
      const failCheck = failedAuthLimiter.check(key, now);
      if (!failCheck.allowed) {
        return {
          status: 429,
          retryAfterSec: failCheck.retryAfterSec,
          code: 'AUTH_RATE_LIMITED',
          error: `Too many failed authentication attempts. Please wait ${failCheck.retryAfterSec}s.`,
        };
      }
      return null;
    },
  };
}

/**
 * Global pre-auth JSON parser: parses up to 1 MB for normal routes, and defers large-body routes
 * (`/api/tts/transcribe`, `/api/voices/replicate`, `/api/credits/slips`) until after auth succeeds.
 */
export function createPreAuthJsonParser(jsonSmall: RequestHandler): RequestHandler {
  return (req, res, next) => {
    if (isLargeBodyPath(req.path)) {
      next();
      return;
    }
    jsonSmall(req, res, next);
  };
}

/**
 * Post-auth large-body JSON parser: mount immediately AFTER the `/api` auth + legal + rate-limit gate.
 */
export function createPostAuthLargeBodyParser(jsonParsers: {
  '12mb': RequestHandler;
  '35mb': RequestHandler;
}): RequestHandler {
  return (req, res, next) => {
    const fullPath = req.baseUrl ? `${req.baseUrl}${req.path}` : req.path;
    const limit = bodyLimitFor(fullPath);
    if (limit === '12mb') {
      jsonParsers['12mb'](req, res, next);
      return;
    }
    if (limit === '35mb') {
      jsonParsers['35mb'](req, res, next);
      return;
    }
    next();
  };
}
