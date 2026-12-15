import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryCreditStore, InsufficientCreditsError } from './creditStore.ts';
import { createMemoryApiKeyStore, KeyDailyLimitError, ServiceKeyCapError } from './apiKeyStore.ts';
import { isFreeRole, withCharge } from './billing.ts';

const quote = { credits: 40, feature: 'speak' as const, model: 'gemini-3.8-flash-tts', units: 100 };
const userActor = { uid: 'u1', role: 'user' as const, actor: 'user' as const };
const usage = { estimatedCostThb: 0.1 };

async function setup(balance: number) {
  const store = createMemoryCreditStore();
  if (balance) await store.adjust('u1', balance, 'seed balance', 'admin');
  const usageCalls: unknown[] = [];
  const orig = store.recordUsage.bind(store);
  store.recordUsage = async (u) => {
    usageCalls.push(u);
    await orig(u);
  };
  return { store, usageCalls };
}

test('isFreeRole: owner, trusted and the bot key are free', () => {
  assert.equal(isFreeRole({ role: 'owner', actor: 'user' }), true);
  assert.equal(isFreeRole({ role: 'trusted', actor: 'user' }), true);
  assert.equal(isFreeRole({ role: 'owner', actor: 'bot' }), true);
  assert.equal(isFreeRole({ role: 'user', actor: 'user' }), false);
});

test('free roles are not charged but usage is recorded', async () => {
  const { store, usageCalls } = await setup(0);
  const r = await withCharge({ store }, { uid: 'o', role: 'owner', actor: 'user' }, quote, async () => ({ usage }));
  assert.equal(r.charged, 0);
  assert.equal(r.balance, null);
  assert.equal(usageCalls.length, 1);
  assert.deepEqual((usageCalls[0] as { credits: number; costThb: number }).credits, 0);
  assert.equal((usageCalls[0] as { costThb: number }).costThb, 0.1);
});

test('user is charged before run', async () => {
  const { store, usageCalls } = await setup(100);
  let seen = -1;
  const r = await withCharge({ store }, userActor, quote, async () => {
    seen = await store.getBalance('u1');
    return { usage };
  });
  assert.equal(seen, 60);
  assert.equal(r.charged, 40);
  assert.equal(r.balance, 60);
  assert.equal((usageCalls[0] as { credits: number }).credits, 40);
});

test('failed run refunds the charge and rethrows', async () => {
  const { store, usageCalls } = await setup(100);
  await assert.rejects(
    () => withCharge({ store }, userActor, quote, async () => {
      throw new Error('gemini down');
    }),
    /gemini down/,
  );
  assert.equal(await store.getBalance('u1'), 100);
  assert.equal(usageCalls.length, 0);
});

test('insufficient balance never calls run', async () => {
  const { store } = await setup(10);
  let ran = false;
  await assert.rejects(
    () => withCharge({ store }, userActor, quote, async () => {
      ran = true;
      return { usage };
    }),
    InsufficientCreditsError,
  );
  assert.equal(ran, false);
});

test('a failing usage record does not fail a paid call', async () => {
  const { store } = await setup(100);
  store.recordUsage = async () => {
    throw new Error('stats down');
  };
  const r = await withCharge({ store }, userActor, quote, async () => ({ usage }));
  assert.equal(r.charged, 40);
  assert.equal(await store.getBalance('u1'), 60);
});

test('personal key charges owner wallet, enforces dailyCreditLimit, and refunds both on failure', async () => {
  const { store } = await setup(200);
  const apiKeys = createMemoryApiKeyStore();
  const { key } = await apiKeys.createPersonalKey({
    ownerUid: 'u1',
    ownerEmail: 'u1@example.com',
    name: 'Test Key',
    dailyCreditLimit: 60,
  });

  const actor = {
    uid: 'u1',
    role: 'user' as const,
    actor: 'personal_key' as const,
    apiKey: { id: key.id, name: key.name, kind: 'personal' as const, dailyCreditLimit: 60 },
  };

  // First call: 40 credits OK
  const r1 = await withCharge({ store, apiKeys }, actor, quote, async () => ({ usage }));
  assert.equal(r1.charged, 40);
  assert.equal(await store.getBalance('u1'), 160);

  // Second call: 40 + 40 = 80 > 60 daily limit → rejected before charging wallet
  await assert.rejects(() => withCharge({ store, apiKeys }, actor, quote, async () => ({ usage })), KeyDailyLimitError);
  assert.equal(await store.getBalance('u1'), 160);

  // Failed call with 20 credits: refunds both wallet and daily key quota
  const smallQuote = { ...quote, credits: 20 };
  await assert.rejects(
    () =>
      withCharge({ store, apiKeys }, actor, smallQuote, async () => {
        throw new Error('upstream fail');
      }),
    /upstream fail/,
  );
  assert.equal(await store.getBalance('u1'), 160);
  // Quota was released so 20 credits can still succeed
  const r2 = await withCharge({ store, apiKeys }, actor, smallQuote, async () => ({ usage }));
  assert.equal(r2.charged, 20);
  assert.equal(await store.getBalance('u1'), 140);
});

test('service key is free for wallet, tracks cost, and blocks at daily THB cap', async () => {
  const { store } = await setup(0);
  const apiKeys = createMemoryApiKeyStore();
  const { key } = await apiKeys.createServiceKey({
    ownerUid: 'owner-1',
    ownerEmail: 'owner@example.com',
    name: 'LINE AutoCut',
    dailyCostCapThb: 10,
  });

  const actor = {
    uid: 'owner-1',
    role: 'owner' as const,
    actor: 'service_key' as const,
    apiKey: { id: key.id, name: key.name, kind: 'service' as const, dailyCreditLimit: null },
  };

  // Call costing 10 THB succeeds with 0 credits charged
  const r = await withCharge({ store, apiKeys }, actor, { ...quote, credits: 0 }, async () => ({
    usage: { estimatedCostThb: 10 },
  }));
  assert.equal(r.charged, 0);

  // Next call is rejected because 10 >= 10 cap
  await assert.rejects(
    () => withCharge({ store, apiKeys }, actor, { ...quote, credits: 0 }, async () => ({ usage: { estimatedCostThb: 1 } })),
    ServiceKeyCapError,
  );
});
