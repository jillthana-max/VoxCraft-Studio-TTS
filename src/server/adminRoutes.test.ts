import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { loginEmailForUsername } from '../shared/loginAccount.ts';
import { DEFAULT_PACKS } from '../shared/pricing.ts';
import { createAdminRouter, summarize } from './adminRoutes.ts';
import { createMemoryApiKeyStore } from './apiKeyStore.ts';
import { createConfigStore, createMemoryConfigBackend } from './configStore.ts';
import { createMemoryCreditStore, type DayStats } from './creditStore.ts';
import { createMemorySlipRepo, createSlipService } from './slipStore.ts';

const day = (d: string, over: Partial<DayStats>): DayStats => ({
  day: d,
  chargedCredits: 0,
  costThb: 0,
  paidCostThb: 0,
  paidCredits: 0,
  calls: 0,
  topupThb: 0,
  topupCredits: 0,
  byFeature: {},
  ...over,
});

test('summarize computes the effective multiplier and handles zero cost', () => {
  const s = summarize([
    day('2026-12-01', { chargedCredits: 400, paidCredits: 400, paidCostThb: 0.5, costThb: 2, botCostThb: 1.2, botCalls: 4, topupThb: 100, topupCredits: 10000 }),
    // 1000 credits from a clone (no measured cost) must not inflate the multiplier
    day('2026-12-02', { chargedCredits: 1400, paidCredits: 400, paidCostThb: 0.5, costThb: 1, botCostThb: 0.3, botCalls: 1 }),
  ]);
  assert.equal(s.topupThb, 100);
  assert.equal(s.topupCredits, 10000);
  assert.equal(s.chargedCredits, 1800);
  assert.equal(s.costThb, 3);
  assert.ok(Math.abs(s.botCostThb - 1.5) < 1e-9);
  assert.equal(s.botCalls, 5);
  assert.equal(s.effectiveMultiplier, 8); // ฿8 charged / ฿1 paid cost
  assert.equal(summarize([day('2026-12-03', { chargedCredits: 50 })]).effectiveMultiplier, null);
});

async function startApp(actorEmail = 'owner@example.com') {
  const credits = createMemoryCreditStore();
  const config = createConfigStore(createMemoryConfigBackend());
  const slips = createSlipService({ repo: createMemorySlipRepo(), credits, getPacks: async () => DEFAULT_PACKS });
  const apiKeys = createMemoryApiKeyStore();
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.locals.authUser = { uid: 'admin', email: actorEmail, role: 'owner', actor: 'user' };
    next();
  });
  app.use(
    '/api/admin',
    createAdminRouter({
      credits,
      config,
      slips,
      apiKeys,
      readSlipImage: async () => null,
      findUserByEmail: async (email) => (email === 'u@example.com' || email === loginEmailForUsername('tester') ? { uid: 'u1', email } : null),
      roleOfEmail: () => 'user',
    }),
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin`;
  return { credits, apiKeys, base, close: () => server.close() };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('adjust route rejects a fractional amount with 400 and accepts a whole one', async () => {
  const t = await startApp();
  try {
    assert.equal((await post(`${t.base}/users/u1/adjust`, { amount: 1.5, reason: 'goodwill' })).status, 400);
    assert.equal((await post(`${t.base}/users/u1/adjust`, { amount: 100, reason: 'x' })).status, 400);
    const ok = await post(`${t.base}/users/u1/adjust`, { amount: 100, reason: 'goodwill' });
    assert.equal(ok.status, 200);
    assert.equal(await t.credits.getBalance('u1'), 100);
  } finally {
    t.close();
  }
});

test('summary rejects ranges over 92 days or bad dates', async () => {
  const t = await startApp();
  try {
    assert.equal((await fetch(`${t.base}/summary?from=2026-01-01&to=2026-12-01`)).status, 400);
    assert.equal((await fetch(`${t.base}/summary?from=bad&to=2026-12-01`)).status, 400);
    assert.equal((await fetch(`${t.base}/summary?from=2026-12-02&to=2026-12-01`)).status, 400);
    const ok = await fetch(`${t.base}/summary?from=2026-12-01&to=2026-12-31`);
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).totals.effectiveMultiplier, null);
  } finally {
    t.close();
  }
});

test('user lookup by email returns uid, role and balance', async () => {
  const t = await startApp();
  try {
    const r = await fetch(`${t.base}/users?email=${encodeURIComponent('u@example.com')}`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { uid: 'u1', email: 'u@example.com', role: 'user', balance: 0 });
    assert.equal((await fetch(`${t.base}/users?email=none@example.com`)).status, 404);
  } finally {
    t.close();
  }
});

test('pricing and payment info validation errors answer 400', async () => {
  const t = await startApp();
  try {
    const bad = await fetch(`${t.base}/pricing`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"clone":-1}' });
    assert.equal(bad.status, 400);
    const pay = await fetch(`${t.base}/payment-info`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bankName: 'x'.repeat(121) }),
    });
    assert.equal(pay.status, 400);
  } finally {
    t.close();
  }
});

test('service-keys routes create, list, update cap, and revoke service keys', async () => {
  const t = await startApp();
  try {
    const createRes = await post(`${t.base}/service-keys`, { name: 'LINE AutoCut' });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { secret: string; key: { id: string; dailyCostCapThb: number } };
    assert.ok(created.secret.startsWith('vxs_'));
    assert.equal(created.key.dailyCostCapThb, 500);

    const patchRes = await fetch(`${t.base}/service-keys/${created.key.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyCostCapThb: 750 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).key.dailyCostCapThb, 750);

    const listRes = await fetch(`${t.base}/service-keys`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { keys: Array<{ id: string; dailyCostCapThb: number }> };
    assert.equal(listData.keys.length, 1);
    assert.equal(listData.keys[0].dailyCostCapThb, 750);

    const delRes = await fetch(`${t.base}/service-keys/${created.key.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(await t.apiKeys.verifyKey(created.secret), null);
  } finally {
    t.close();
  }
});

test('service-keys routes accept and update naturalVoiceTags and reject invalid tags', async () => {
  const t = await startApp();
  try {
    const createRes = await post(`${t.base}/service-keys`, {
      name: 'LINE AutoCut Quiet',
      naturalVoiceTags: ['breath', 'sigh'],
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      secret: string;
      key: { id: string; dailyCostCapThb: number; naturalVoiceTags: string[] };
    };
    assert.deepEqual(created.key.naturalVoiceTags, ['breath', 'sigh']);

    const badCreate = await post(`${t.base}/service-keys`, {
      name: 'Bad',
      naturalVoiceTags: ['nope'],
    });
    assert.equal(badCreate.status, 400);

    const patchRes = await fetch(`${t.base}/service-keys/${created.key.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ naturalVoiceTags: ['breath'] }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { key: { dailyCostCapThb: number; naturalVoiceTags: string[] } };
    assert.deepEqual(patched.key.naturalVoiceTags, ['breath']);
    assert.equal(patched.key.dailyCostCapThb, 500);
  } finally {
    t.close();
  }
});

test('users can be looked up by username as well as by email', async () => {
  const app = await startApp();
  try {
    const status = async (q: string) => (await fetch(`${app.base}/users?email=${encodeURIComponent(q)}`)).status;
    assert.equal(await status('Tester'), 200);
    assert.equal(await status('u@example.com'), 200);
    assert.equal(await status('nobody'), 404);
  } finally {
    app.close();
  }
});

test('an admin signed in with a password cannot create service keys', async () => {
  const app = await startApp(loginEmailForUsername('admin'));
  try {
    const r = await post(`${app.base}/service-keys`, { name: 'x', dailyCostCapThb: 10 });
    assert.equal(r.status, 403);
    assert.equal((await app.apiKeys.listServiceKeys()).length, 0);
  } finally {
    app.close();
  }
});
