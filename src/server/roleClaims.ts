import type { StudioRole } from './authGuard.ts';

/** Minimal slice of firebase-admin Auth used here (injectable for tests). */
export interface ClaimsAuth {
  getUser(uid: string): Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
  revokeRefreshTokens?(uid: string): Promise<void>;
}

const ROLE_RANK: Record<StudioRole, number> = {
  user: 1,
  trusted: 2,
  owner: 3,
};

function isStudioRole(value: unknown): value is StudioRole {
  return value === 'owner' || value === 'trusted' || value === 'user';
}

/** True when `previousRole` had higher privileges than `nextRole`. */
export function isRoleDowngrade(previousRole: unknown, nextRole: StudioRole): boolean {
  return isStudioRole(previousRole) && ROLE_RANK[previousRole] > ROLE_RANK[nextRole];
}

/**
 * Mirrors the server-resolved role into the `vcRole` custom claim so Firestore/Storage
 * rules can check it. Returns true when the claim changed (client must refresh its token).
 * On role downgrade (SEC-009), also revokes refresh tokens so stale higher-privilege
 * sessions cannot continue renewing tokens.
 */
export async function syncRoleClaim(auth: ClaimsAuth, uid: string, role: StudioRole): Promise<boolean> {
  const user = await auth.getUser(uid);
  const claims = user.customClaims ?? {};
  if (claims.vcRole === role) return false;
  const downgraded = isRoleDowngrade(claims.vcRole, role);
  await auth.setCustomUserClaims(uid, { ...claims, vcRole: role });
  if (downgraded && auth.revokeRefreshTokens) {
    await auth.revokeRefreshTokens(uid);
  }
  return true;
}

/**
 * Guarded helper for SEC-009:
 * - Clears `vcRole` and revokes refresh tokens when a disallowed user (`role === null`)
 *   presents an ID token that still carries `vcRole`.
 * - Syncs and revokes refresh tokens when a downgraded user presents a stale higher-role token.
 * Uses a bounded in-memory cooldown map so repeated requests with the same stale token
 * do not loop or spam Firebase Auth Admin APIs.
 */
export function createRoleClaimRevoker(options?: {
  cooldownMs?: number;
  maxEntries?: number;
  now?: () => number;
}) {
  const cooldownMs = options?.cooldownMs ?? 5 * 60_000;
  const maxEntries = options?.maxEntries ?? 1000;
  const now = options?.now ?? (() => Date.now());
  const handled = new Map<string, number>();

  const remember = (key: string) => {
    if (!handled.has(key) && handled.size >= maxEntries) {
      const oldest = handled.keys().next().value;
      if (oldest !== undefined) handled.delete(oldest);
    }
    handled.set(key, now() + cooldownMs);
  };

  const inCooldown = (key: string): boolean => {
    const exp = handled.get(key);
    if (exp === undefined) return false;
    if (exp > now()) return true;
    handled.delete(key);
    return false;
  };

  return {
    /**
     * Clears `vcRole` and revokes refresh tokens ONLY when the incoming token still has
     * a non-empty `vcRole` claim and the user has not already been cleared.
     */
    async revokeIfClaimPresent(auth: ClaimsAuth, uid: string, tokenRole: unknown): Promise<boolean> {
      if (typeof tokenRole !== 'string' || !tokenRole) return false;
      const key = `disallow:${uid}`;
      if (inCooldown(key)) return false;

      const user = await auth.getUser(uid);
      const claims = user.customClaims ?? {};
      remember(key);
      if (claims.vcRole === undefined || claims.vcRole === null) {
        return false;
      }
      const nextClaims: Record<string, unknown> = { ...claims };
      delete nextClaims.vcRole;
      await auth.setCustomUserClaims(uid, nextClaims);
      if (auth.revokeRefreshTokens) {
        await auth.revokeRefreshTokens(uid);
      }
      return true;
    },

    /**
     * Syncs a role downgrade immediately on any `/api` request when the token still carries
     * a higher `vcRole` than the newly resolved role (without waiting for `/api/auth/me`).
     */
    async syncDowngradeIfNeeded(
      auth: ClaimsAuth,
      uid: string,
      tokenRole: unknown,
      role: StudioRole,
    ): Promise<boolean> {
      if (!isRoleDowngrade(tokenRole, role)) return false;
      const key = `downgrade:${uid}:${role}`;
      if (inCooldown(key)) return false;

      remember(key);
      return syncRoleClaim(auth, uid, role);
    },
  };
}
