/**
 * Route-level authorization for /api/* (path relative to /api). Paths are compared
 * case-insensitively because Express routing is case-insensitive: "/API/Bot/History"
 * reaches the same handler as "/api/bot/history".
 */
import type { StudioRole } from './authGuard.ts';

export type ApiAccess = { ok: true } | { ok: false; status: 401 | 402 | 403; code: string };

export function classifyApiPath(path: string, method: string) {
  const p = path.toLowerCase().replace(/\/+$/, '') || '/';
  return {
    ownerOnly: p.startsWith('/bot/history') || p.startsWith('/bot/usage'),
    admin: p === '/admin' || p.startsWith('/admin/'),
    account:
      p === '/credits' ||
      p.startsWith('/credits/') ||
      p === '/account' ||
      p.startsWith('/account/') ||
      p === '/legal' ||
      p.startsWith('/legal/'),
    session: p === '/auth/me',
    legal: p === '/legal' || p.startsWith('/legal/'),
    accountDelete: p === '/account' && method.toUpperCase() === 'DELETE',
    botSpeak: p === '/bot/speak',
    paid:
      method.toUpperCase() === 'POST' &&
      (p.startsWith('/tts/') || p === '/bot/speak' || p === '/voices/replicate' || p === '/voices/design'),
  };
}

/**
 * Signed-in human users must accept the current Terms & Privacy version before using
 * studio/API routes. Auth status, legal acceptance endpoints, and account deletion remain
 * reachable so users can accept or leave without being trapped.
 */
export function requiresAppLegalAcceptance(path: string, method: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '') || '/';
  if (p === '/health' || p === '/auth/me' || p === '/legal' || p.startsWith('/legal/')) return false;
  if (p === '/account' && method.toUpperCase() === 'DELETE') return false;
  return true;
}

export function authorizeApiRequest(req: {
  path: string;
  method: string;
  actor: 'user' | 'bot';
  role: StudioRole;
}): ApiAccess {
  const c = classifyApiPath(req.path, req.method);
  if (req.actor === 'bot') {
    return c.ownerOnly || c.session || c.admin || c.account ? { ok: false, status: 403, code: 'OWNER_AUTH_REQUIRED' } : { ok: true };
  }
  // Owner-management routes and the bot endpoint (it uses the owner's voices and caps)
  if ((c.ownerOnly || c.botSpeak || c.admin) && req.role !== 'owner') return { ok: false, status: 403, code: 'OWNER_ONLY' };
  // Paid routes charge credits themselves (billing.ts withCharge)
  return { ok: true };
}

/** The client must refresh its ID token when the claim changed or its token lacks the current role. */
export function needsTokenRefresh(claimsUpdated: boolean, tokenRole: unknown, role: StudioRole): boolean {
  return claimsUpdated || tokenRole !== role;
}
