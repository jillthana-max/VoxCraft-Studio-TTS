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
    session: p === '/auth/me',
    botSpeak: p === '/bot/speak',
    paid:
      method.toUpperCase() === 'POST' &&
      (p.startsWith('/tts/') || p === '/bot/speak' || p === '/voices/replicate' || p === '/voices/design'),
  };
}

export function authorizeApiRequest(req: {
  path: string;
  method: string;
  actor: 'user' | 'bot';
  role: StudioRole;
}): ApiAccess {
  const c = classifyApiPath(req.path, req.method);
  if (req.actor === 'bot') {
    return c.ownerOnly || c.session ? { ok: false, status: 403, code: 'OWNER_AUTH_REQUIRED' } : { ok: true };
  }
  // Owner-management routes and the bot endpoint (it uses the owner's voices and caps)
  if ((c.ownerOnly || c.botSpeak) && req.role !== 'owner') return { ok: false, status: 403, code: 'OWNER_ONLY' };
  // Phase 3 replaces this with the credit check
  if (c.paid && req.role === 'user') return { ok: false, status: 402, code: 'CREDITS_REQUIRED' };
  return { ok: true };
}

/** The client must refresh its ID token when the claim changed or its token lacks the current role. */
export function needsTokenRefresh(claimsUpdated: boolean, tokenRole: unknown, role: StudioRole): boolean {
  return claimsUpdated || tokenRole !== role;
}
