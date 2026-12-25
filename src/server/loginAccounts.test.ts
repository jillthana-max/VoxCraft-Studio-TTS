import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { loginEmailForUsername } from '../shared/loginAccount.ts';
import {
  createCachedLoginAccountStore,
  createLoginAccountRouter,
  createMemoryLoginAccountStore,
  resolveAccountRole,
  type LoginAuthAdmin,
} from './loginAccounts.ts';

const SECRET = 'correct horse battery';

function fakeAuth() {
  const users = new Map<string, { uid: string; email: string; password: string; emailVerified: boolean }>();
  const revoked: string[] = [];
  let n = 0;
  const auth: LoginAuthAdmin = {
    async createUser(input) {
      if ([...users.values()].some((u) => u.email === input.email)) {
        throw Object.assign(new Error('exists'), { code: 'auth/email-already-exists' });
      }
      const uid = `uid-${++n}`;
      users.set(uid, { uid, email: input.email, password: input.password, emailVerified: input.emailVerified });
      return { uid };
    },
    async getUserByEmail(email) {
      const u = [...users.values()].find((x) => x.email === email);
      if (!u) throw Object.assign(new Error('none'), { code: 'auth/user-not-found' });
      return { uid: u.uid };
    },
    async updateUser(uid, patch) {
      Object.assign(users.get(uid)!, patch);
    },
    async deleteUser(uid) {
      users.delete(uid);
    },
    async revokeRefreshTokens(uid) {
      revoked.push(uid);
    },
  };
  return { auth, users, revoked };
}

async function startApp(actorEmail = 'owner@example.com') {
  const store = createMemoryLoginAccountStore();
  const fake = fakeAuth();
  const deletedAccounts: string[] = [];
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.locals.authUser = { uid: 'admin', email: actorEmail, role: 'owner', actor: 'user' };
    next();
  });
  app.use(
    '/la',
    createLoginAccountRouter({
      store,
      auth: () => fake.auth,
      deleteAccount: async (uid) => {
        deletedAccounts.push(uid);
        await fake.auth.deleteUser(uid);
      },
    }),
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/la`;
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { ...fake, store, deletedAccounts, send, close: () => server.close() };
}

test('create → list: account is verified at Firebase and the password is never returned', async () => {
  const app = await startApp();
  try {
    const r = await app.send('POST', '/', { username: 'Tester', password: SECRET, role: 'user' });
    assert.equal(r.status, 201);
    const text = await r.text();
    assert.ok(!text.includes(SECRET));
    const user = [...app.users.values()][0];
    assert.equal(user.email, loginEmailForUsername('tester'));
    assert.equal(user.emailVerified, true);

    const listed = await (await app.send('GET', '/')).text();
    assert.ok(!listed.includes(SECRET));
    assert.deepEqual(
      JSON.parse(listed).accounts.map((a: { username: string; role: string }) => [a.username, a.role]),
      [['tester', 'user']],
    );
    assert.ok(!JSON.stringify(await app.store.get('tester')).includes(SECRET));
  } finally {
    app.close();
  }
});

test('bad input and duplicates are refused', async () => {
  const app = await startApp();
  try {
    const status = async (b: unknown) => (await app.send('POST', '/', b)).status;
    assert.equal(await status({ username: 'a', password: SECRET, role: 'user' }), 400);
    assert.equal(await status({ username: 'tester', password: 'short', role: 'user' }), 400);
    assert.equal(await status({ username: 'boss', password: '12345678', role: 'owner' }), 400);
    assert.equal(await status({ username: 'tester', password: SECRET, role: 'root' }), 400);
    assert.equal(await status({ username: 'tester', password: SECRET, role: 'user' }), 201);
    assert.equal(await status({ username: 'TESTER', password: SECRET, role: 'owner' }), 409);
    assert.equal((await app.store.get('tester'))?.role, 'user');
  } finally {
    app.close();
  }
});

test('a self-registered squatter on the internal email is replaced, not reused', async () => {
  const app = await startApp();
  try {
    const squat = await app.auth.createUser({
      email: loginEmailForUsername('tester'),
      password: 'attacker-knows-this',
      emailVerified: false,
      displayName: 'x',
    });
    assert.equal((await app.send('POST', '/', { username: 'tester', password: SECRET, role: 'user' })).status, 201);
    assert.ok(!app.users.has(squat.uid));
    assert.notEqual((await app.store.get('tester'))?.uid, squat.uid);
  } finally {
    app.close();
  }
});

test('password reset signs out old sessions; delete removes the account and its data', async () => {
  const app = await startApp();
  try {
    await app.send('POST', '/', { username: 'tester', password: SECRET, role: 'user' });
    const uid = (await app.store.get('tester'))!.uid;
    assert.equal((await app.send('PUT', '/tester/password', { password: 'short' })).status, 400);
    assert.equal((await app.send('PUT', '/tester/password', { password: 'another good one' })).status, 200);
    assert.equal(app.users.get(uid)?.password, 'another good one');
    assert.deepEqual(app.revoked, [uid]);
    assert.equal((await app.send('PUT', '/nobody/password', { password: SECRET })).status, 404);

    assert.equal((await app.send('DELETE', '/tester')).status, 200);
    assert.deepEqual(app.deletedAccounts, [uid]);
    assert.equal(await app.store.get('tester'), null);
    assert.equal((await app.send('DELETE', '/tester')).status, 404);
  } finally {
    app.close();
  }
});

test('an admin who signed in with a password cannot manage login accounts', async () => {
  const app = await startApp(loginEmailForUsername('admin'));
  try {
    for (const [m, p] of [['GET', '/'], ['POST', '/'], ['PUT', '/x/password'], ['DELETE', '/x']]) {
      const r = await app.send(m, p, m === 'GET' ? undefined : { username: 'evil', password: SECRET, role: 'owner' });
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.equal((await r.json()).code, 'GOOGLE_OWNER_ONLY');
    }
    assert.equal(app.users.size, 0);
  } finally {
    app.close();
  }
});

test('resolveAccountRole: stored role needs a verified email and the same uid', async () => {
  const store = createMemoryLoginAccountStore();
  await store.create({ username: 'tester', uid: 'u1', role: 'user', createdAtMs: 1, createdBy: 'o' });
  const email = loginEmailForUsername('tester');
  const googleRole = () => 'user' as const; // as if PUBLIC_SIGNUP=true
  const role = (id: { email?: string; email_verified?: boolean; uid?: string }) => resolveAccountRole(id, store, googleRole);

  assert.equal(await role({ email, email_verified: true, uid: 'u1' }), 'user');
  assert.equal(await role({ email, email_verified: false, uid: 'u1' }), null);
  assert.equal(await role({ email, email_verified: true, uid: 'someone-else' }), null);
  // the internal domain never falls through to the public sign-up rule
  assert.equal(await role({ email: loginEmailForUsername('ghost'), email_verified: true, uid: 'u9' }), null);
  assert.equal(await role({ email: 'a@example.com', email_verified: true, uid: 'u2' }), 'user');
});

test('cached store: repeated reads hit the database once; changes show at once', async () => {
  const inner = createMemoryLoginAccountStore();
  let reads = 0;
  let clock = 0;
  const store = createCachedLoginAccountStore(
    { ...inner, get: (u) => (reads++, inner.get(u)) },
    { ttlMs: 1000, now: () => clock },
  );
  assert.equal(await store.get('tester'), null);
  await store.create({ username: 'tester', uid: 'u1', role: 'user', createdAtMs: 1, createdBy: 'o' });
  assert.equal((await store.get('tester'))?.uid, 'u1');
  await store.get('tester');
  assert.equal(reads, 2);
  clock = 1001;
  await store.get('tester');
  assert.equal(reads, 3);
  await store.remove('tester');
  assert.equal(await store.get('tester'), null);
});
