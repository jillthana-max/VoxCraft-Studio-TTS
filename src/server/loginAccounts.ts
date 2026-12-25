/**
 * Username/password accounts created by the owner in the admin page.
 * `loginAccounts/{username}` (Firestore, server-only) says which Firebase uid may use a username and
 * with which role. Passwords live only in Firebase Auth: they are never stored, returned or logged here.
 */
import express from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  checkNewPassword,
  isLoginEmail,
  loginEmailForUsername,
  minPasswordLength,
  normalizeUsername,
  usernameFromLoginEmail,
  type PasswordProblem,
} from '../shared/loginAccount.ts';
import type { StudioRole, VerifiedTokenIdentity } from './authGuard.ts';
import { asyncRoute } from './processGuards.ts';

const COLLECTION = 'loginAccounts';
const ROLES: readonly StudioRole[] = ['owner', 'trusted', 'user'];
const isRole = (v: unknown): v is StudioRole => ROLES.includes(v as StudioRole);

export interface LoginAccount {
  username: string;
  uid: string;
  role: StudioRole;
  createdAtMs: number;
  createdBy: string;
}

export interface LoginAccountStore {
  get(username: string): Promise<LoginAccount | null>;
  list(): Promise<LoginAccount[]>;
  /** False when the username is already taken. */
  create(account: LoginAccount): Promise<boolean>;
  remove(username: string): Promise<void>;
}

export function createMemoryLoginAccountStore(): LoginAccountStore {
  const map = new Map<string, LoginAccount>();
  return {
    async get(username) {
      const a = map.get(username);
      return a ? { ...a } : null;
    },
    async list() {
      return [...map.values()].map((a) => ({ ...a }));
    },
    async create(account) {
      if (map.has(account.username)) return false;
      map.set(account.username, { ...account });
      return true;
    },
    async remove(username) {
      map.delete(username);
    },
  };
}

function fromDoc(username: string, d: Record<string, unknown> | undefined): LoginAccount | null {
  if (!d || typeof d.uid !== 'string' || !d.uid || !isRole(d.role)) return null;
  return {
    username,
    uid: d.uid,
    role: d.role,
    createdAtMs: Number(d.createdAtMs) || 0,
    createdBy: typeof d.createdBy === 'string' ? d.createdBy : '',
  };
}

export function createFirestoreLoginAccountStore(db: Firestore): LoginAccountStore {
  const col = db.collection(COLLECTION);
  return {
    async get(username) {
      return fromDoc(username, (await col.doc(username).get()).data());
    },
    async list() {
      const snap = await col.limit(200).get();
      return snap.docs.map((d) => fromDoc(d.id, d.data())).filter((a): a is LoginAccount => a !== null);
    },
    async create(account) {
      try {
        await col.doc(account.username).create({ ...account });
        return true;
      } catch (err) {
        if ((err as { code?: number }).code === 6) return false; // ALREADY_EXISTS
        throw err;
      }
    },
    async remove(username) {
      await col.doc(username).delete();
    },
  };
}

/** Bounded TTL cache: every /api call of a password account needs its role. Changes clear the entry at once. */
export function createCachedLoginAccountStore(
  inner: LoginAccountStore,
  options?: { ttlMs?: number; maxEntries?: number; now?: () => number },
): LoginAccountStore {
  const ttlMs = options?.ttlMs ?? 30_000;
  const maxEntries = options?.maxEntries ?? 500;
  const now = options?.now ?? (() => Date.now());
  const cache = new Map<string, { account: LoginAccount | null; expiresAtMs: number }>();
  return {
    async get(username) {
      const hit = cache.get(username);
      if (hit && hit.expiresAtMs > now()) return hit.account ? { ...hit.account } : null;
      const account = await inner.get(username);
      if (!cache.has(username) && cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(username, { account, expiresAtMs: now() + ttlMs });
      return account ? { ...account } : null;
    },
    list: () => inner.list(),
    async create(account) {
      const created = await inner.create(account);
      cache.delete(account.username);
      return created;
    },
    async remove(username) {
      await inner.remove(username);
      cache.delete(username);
    },
  };
}

/**
 * Role for any signed-in identity. Internal login emails are decided ONLY by the stored account (same
 * uid, verified) and never reach the email allowlists or PUBLIC_SIGNUP: anyone can register an
 * unverified password user at Firebase with the public web key.
 */
export async function resolveAccountRole(
  identity: VerifiedTokenIdentity & { uid?: string },
  store: Pick<LoginAccountStore, 'get'>,
  roleOfOrdinaryEmail: (identity: VerifiedTokenIdentity) => StudioRole | null,
): Promise<StudioRole | null> {
  if (!isLoginEmail(identity.email)) return roleOfOrdinaryEmail(identity);
  const username = usernameFromLoginEmail(identity.email);
  if (!username || identity.email_verified !== true || !identity.uid) return null;
  const account = await store.get(username);
  return account && account.uid === identity.uid ? account.role : null;
}

/** Slice of firebase-admin Auth used here (injectable for tests). */
export interface LoginAuthAdmin {
  createUser(input: { email: string; password: string; emailVerified: boolean; displayName: string }): Promise<{ uid: string }>;
  getUserByEmail(email: string): Promise<{ uid: string }>;
  updateUser(uid: string, patch: { password: string }): Promise<unknown>;
  deleteUser(uid: string): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
}

export interface LoginAccountDeps {
  store: LoginAccountStore;
  auth: () => LoginAuthAdmin;
  /** Full data + Firebase user deletion for this uid (same as self-service account deletion). */
  deleteAccount: (uid: string) => Promise<unknown>;
}

const PASSWORD_ERRORS: Record<PasswordProblem, (role: StudioRole) => string> = {
  TOO_SHORT: (role) => `รหัสผ่านต้องยาวอย่างน้อย ${minPasswordLength(role)} ตัวอักษร`,
  TOO_LONG: () => 'รหัสผ่านยาวเกินไป (ไม่เกิน 128 ตัวอักษร)',
  SAME_AS_USERNAME: () => 'รหัสผ่านต้องไม่เหมือนชื่อผู้ใช้',
};

/** Mounted at /api/admin/login-accounts, behind the owner-only /api gate. */
export function createLoginAccountRouter(deps: LoginAccountDeps) {
  const router = express.Router({ caseSensitive: true });
  const bad = (res: express.Response, error: string) => {
    res.status(400).json({ code: 'BAD_INPUT', error });
  };
  const findAccount = async (req: express.Request, res: express.Response) => {
    const username = normalizeUsername(req.params.username);
    const account = username ? await deps.store.get(username) : null;
    if (!account) res.status(404).json({ code: 'NOT_FOUND', error: 'ไม่พบชื่อผู้ใช้นี้' });
    return account;
  };

  // A leaked admin password must not be able to mint more admins or lock the real owner's testers out.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (isLoginEmail((res.locals.authUser as { email?: string }).email)) {
      res.status(403).json({
        code: 'GOOGLE_OWNER_ONLY',
        error: 'จัดการบัญชีเข้าใช้ได้เฉพาะเจ้าของที่เข้าสู่ระบบด้วย Google',
      });
      return;
    }
    next();
  });

  router.get('/', asyncRoute(async (_req, res) => {
    const accounts = (await deps.store.list()).sort((a, b) => b.createdAtMs - a.createdAtMs);
    res.json({ accounts: accounts.map(({ username, uid, role, createdAtMs }) => ({ username, uid, role, createdAtMs })) });
  }));

  router.post('/', asyncRoute(async (req, res) => {
    const { password, role } = req.body ?? {};
    const username = normalizeUsername(req.body?.username);
    if (!username) return bad(res, 'ชื่อผู้ใช้ต้องเป็น a–z, 0–9, _ หรือ - ยาว 3–32 ตัว');
    if (!isRole(role)) return bad(res, 'ไม่รู้จักสิทธิ์ที่เลือก');
    const problem = checkNewPassword(password, username, role);
    if (problem) return bad(res, PASSWORD_ERRORS[problem](role));

    const taken = () => {
      res.status(409).json({ code: 'USERNAME_TAKEN', error: 'มีชื่อผู้ใช้นี้แล้ว' });
    };
    if (await deps.store.get(username)) return taken();

    const auth = deps.auth();
    const user = { email: loginEmailForUsername(username), password, emailVerified: true, displayName: username };
    let uid: string;
    try {
      uid = (await auth.createUser(user)).uid;
    } catch (err) {
      if ((err as { code?: string }).code !== 'auth/email-already-exists') throw err;
      // No stored account, yet Firebase has the address: a leftover or somebody's self-registration.
      // Start from a clean user so an old password, session or linked provider cannot survive.
      await auth.deleteUser((await auth.getUserByEmail(user.email)).uid);
      uid = (await auth.createUser(user)).uid;
    }
    const account: LoginAccount = {
      username,
      uid,
      role,
      createdAtMs: Date.now(),
      createdBy: (res.locals.authUser as { uid: string }).uid,
    };
    let created = false;
    try {
      created = await deps.store.create(account);
    } finally {
      if (!created) await auth.deleteUser(uid);
    }
    if (!created) return taken();
    res.status(201).json({ account: { username, uid, role, createdAtMs: account.createdAtMs } });
  }));

  router.put('/:username/password', asyncRoute(async (req, res) => {
    const account = await findAccount(req, res);
    if (!account) return;
    const problem = checkNewPassword(req.body?.password, account.username, account.role);
    if (problem) return bad(res, PASSWORD_ERRORS[problem](account.role));
    await deps.auth().updateUser(account.uid, { password: req.body.password });
    await deps.auth().revokeRefreshTokens(account.uid);
    res.json({ updated: true });
  }));

  router.delete('/:username', asyncRoute(async (req, res) => {
    const account = await findAccount(req, res);
    if (!account) return;
    await deps.deleteAccount(account.uid);
    await deps.store.remove(account.username);
    res.json({ deleted: true });
  }));

  return router;
}
