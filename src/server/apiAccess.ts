/**
 * Route-level authorization for /api/* (path relative to /api). Paths are compared
 * case-insensitively because Express routing is case-insensitive: "/API/Bot/History"
 * reaches the same handler as "/api/bot/history".
 */
import type { StudioRole } from './authGuard.ts';

export type ApiActor = 'user' | 'bot' | 'personal_key' | 'service_key';
export type ApiAccess = { ok: true } | { ok: false; status: 401 | 402 | 403; code: string };

export function classifyApiPath(path: string, method: string) {
  const p = path.toLowerCase().replace(/\/+$/, '') || '/';
  const m = method.toUpperCase();
  const botHistory = p === '/bot/history' || p.startsWith('/bot/history/');
  const botHistoryItem = p.startsWith('/bot/history/');
  const botUsage = p === '/bot/usage' || p.startsWith('/bot/usage/');
  return {
    botHistory,
    botHistoryAllowedForKey:
      (m === 'GET' && botHistory) || (m === 'DELETE' && botHistoryItem),
    botUsage,
    ownerOnly: botHistory || botUsage,
    admin: p === '/admin' || p.startsWith('/admin/'),
    account: p === '/credits' || p.startsWith('/credits/'),
    keys: p === '/keys' || p.startsWith('/keys/'),
    session: p === '/auth/me',
    botSpeak: p === '/bot/speak',
    botSpeakAllowedForKey: m === 'POST' && p === '/bot/speak',
    paid:
      m === 'POST' &&
      (p.startsWith('/tts/') || p === '/bot/speak' || p === '/voices/replicate' || p === '/voices/design'),
  };
}

export function authorizeApiRequest(req: {
  path: string;
  method: string;
  actor: ApiActor;
  role: StudioRole;
}): ApiAccess {
  const c = classifyApiPath(req.path, req.method);
  if (req.actor === 'bot') {
    return c.ownerOnly || c.session || c.admin || c.account || c.keys
      ? { ok: false, status: 403, code: 'OWNER_AUTH_REQUIRED' }
      : { ok: true };
  }
  if (req.actor === 'personal_key' || req.actor === 'service_key') {
    return c.botSpeakAllowedForKey || c.botHistoryAllowedForKey
      ? { ok: true }
      : { ok: false, status: 403, code: 'KEY_NOT_ALLOWED_HERE' };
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
