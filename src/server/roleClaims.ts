import type { StudioRole } from './authGuard.ts';

/** Minimal slice of firebase-admin Auth used here (injectable for tests). */
export interface ClaimsAuth {
  getUser(uid: string): Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
}

/**
 * Mirrors the server-resolved role into the `vcRole` custom claim so Firestore/Storage
 * rules can check it. Returns true when the claim changed (client must refresh its token).
 */
export async function syncRoleClaim(auth: ClaimsAuth, uid: string, role: StudioRole): Promise<boolean> {
  const user = await auth.getUser(uid);
  const claims = user.customClaims ?? {};
  if (claims.vcRole === role) return false;
  await auth.setCustomUserClaims(uid, { ...claims, vcRole: role });
  return true;
}
