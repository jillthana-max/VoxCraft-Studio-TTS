/**
 * Username/password accounts. Firebase Auth only knows email + password, so every username maps to
 * an internal address under a domain that can never exist (RFC 2606 `.invalid`): no mail — including
 * password-reset links — can ever be delivered for it.
 */
import type { ClientRole } from './types.ts';

const LOGIN_EMAIL_DOMAIN = 'login.voxcraft.invalid';
const USERNAME = /^[a-z0-9][a-z0-9_-]{1,30}[a-z0-9]$/;
const MAX_PASSWORD = 128;

/** Trimmed lower-case username, or null when it is not 3–32 of a–z 0–9 _ - (starting/ending with a letter or digit). */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().toLowerCase();
  return USERNAME.test(name) ? name : null;
}

export function loginEmailForUsername(username: string): string {
  return `${username}@${LOGIN_EMAIL_DOMAIN}`;
}

/** The username behind an internal login email; null for every ordinary email address. */
export function usernameFromLoginEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const [name, domain, ...rest] = email.trim().toLowerCase().split('@');
  return rest.length === 0 && domain === LOGIN_EMAIL_DOMAIN ? normalizeUsername(name) : null;
}

export function isLoginEmail(email: unknown): boolean {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(`@${LOGIN_EMAIL_DOMAIN}`);
}

/** What screens show for an account: the username, or the real email of a Google account. */
export function accountDisplayName(email: string | null | undefined): string | null {
  return usernameFromLoginEmail(email) ?? email ?? null;
}

/** owner/trusted spend the studio's Gemini money without credits, so they need a longer password. */
export function minPasswordLength(role: ClientRole): number {
  return role === 'user' ? 8 : 12;
}

export type PasswordProblem = 'TOO_SHORT' | 'TOO_LONG' | 'SAME_AS_USERNAME';

export function checkNewPassword(password: unknown, username: string, role: ClientRole): PasswordProblem | null {
  if (typeof password !== 'string' || password.length < minPasswordLength(role)) return 'TOO_SHORT';
  if (password.length > MAX_PASSWORD) return 'TOO_LONG';
  if (password.trim().toLowerCase() === username.trim().toLowerCase()) return 'SAME_AS_USERNAME';
  return null;
}

export type SignInErrorKey =
  | 'authErrWrongPassword'
  | 'authErrTooMany'
  | 'authErrNotEnabled'
  | 'authErrNetwork'
  | 'authErrUnknown';

/** Firebase sign-in error code → translation key. Never says whether the username exists. */
export function signInErrorKey(code: unknown): SignInErrorKey {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
    case 'auth/user-disabled':
      return 'authErrWrongPassword';
    case 'auth/too-many-requests':
      return 'authErrTooMany';
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return 'authErrNotEnabled';
    case 'auth/network-request-failed':
      return 'authErrNetwork';
    default:
      return 'authErrUnknown';
  }
}
