import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InsufficientCreditsError,
  applyLedgerAmount,
  createCreditStore,
  createMemoryCreditStore,
} from './creditStore.ts';

async function funded(balance: number) {
  const store = createMemoryCreditStore();
  if (balance > 0) await store.adjust('u1', balance, 'seed balance', 'admin');
  return store;
}

test('applyLedgerAmount refuses to go below zero', () => {
  assert.equal(applyLedgerAmount(100, -40), 60);
  assert.throws(() => applyLedgerAmount(10, -11), InsufficientCreditsError);
});

test('new wallets start at zero', async () => {
  const store = createMemoryCreditStore();
  assert.equal(await store.getBalance('nobody'), 0);
});

test('charge deducts and writes a ledger entry', async () => {
  const store = await funded(100);
  const r = await store.charge('u1', 40, { feature: 'speak', model: 'm', units: 100 });
  assert.equal(r.balanceAfter, 60);
  assert.equal(await store.getBalance('u1'), 60);
  const [latest] = await store.listLedger('u1');
  assert.equal(latest.id, r.entryId);
  assert.equal(latest.type, 'charge');
  assert.equal(latest.amount, -40);
  assert.equal(latest.balanceAfter, 60);
  assert.equal(latest.feature, 'speak');
});

test('charge throws InsufficientCreditsError with required and balance', async () => {
  const store = await funded(30);
  await assert.rejects(
    () => store.charge('u1', 40, { feature: 'speak' }),
    (err: unknown) => err instanceof InsufficientCreditsError && err.required === 40 && err.balance === 30,
  );
  assert.equal(await store.getBalance('u1'), 30);
});

test('charge rejects non-positive or fractional amounts', async () => {
  const store = await funded(100);
  await assert.rejects(() => store.charge('u1', 0, { feature: 'speak' }));
  await assert.rejects(() => store.charge('u1', 1.5, { feature: 'speak' }));
});

test('concurrent charges never overdraw', async () => {
  const store = await funded(100);
  const results = await Promise.allSettled([
    store.charge('u1', 40, { feature: 'speak' }),
    store.charge('u1', 40, { feature: 'speak' }),
    store.charge('u1', 40, { feature: 'speak' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.equal(await store.getBalance('u1'), 20);
});

test('refund is idempotent per charge', async () => {
  const store = await funded(100);
  const c = await store.charge('u1', 40, { feature: 'speak' });
  const first = await store.refund('u1', c.entryId);
  const second = await store.refund('u1', c.entryId);
  assert.equal(first.refunded, true);
  assert.equal(second.refunded, false);
  assert.equal(await store.getBalance('u1'), 100);
  const refunds = (await store.listLedger('u1')).filter((e) => e.type === 'refund_failed_call');
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].id, `refund_${c.entryId}`);
  assert.equal(refunds[0].refundOf, c.entryId);
});

test('refund of an unknown charge does nothing', async () => {
  const store = await funded(100);
  const r = await store.refund('u1', 'missing');
  assert.equal(r.refunded, false);
  assert.equal(await store.getBalance('u1'), 100);
});

test('adjust requires a reason and cannot go below zero', async () => {
  const store = await funded(50);
  await assert.rejects(() => store.adjust('u1', 10, 'no', 'admin'));
  await assert.rejects(() => store.adjust('u1', 0, 'valid reason', 'admin'));
  await assert.rejects(() => store.adjust('u1', -60, 'valid reason', 'admin'), InsufficientCreditsError);
  const r = await store.adjust('u1', -50, 'valid reason', 'admin');
  assert.equal(r.balanceAfter, 0);
  const [latest] = await store.listLedger('u1');
  assert.equal(latest.type, 'admin_adjust');
  assert.equal(latest.reason, 'valid reason');
  assert.equal(latest.adminUid, 'admin');
});

test('topup runs guard inside the operation and aborts the topup if guard throws', async () => {
  const store = createMemoryCreditStore();
  let guardRan = false;
  await store.topup('u1', 10000, { slipId: 's1', packId: 'p100', transferredThb: 100, adminUid: 'a' }, async () => {
    guardRan = true;
  });
  assert.equal(guardRan, true);
  assert.equal(await store.getBalance('u1'), 10000);
  await assert.rejects(() =>
    store.topup('u1', 10000, { slipId: 's2', packId: 'p100', transferredThb: 100, adminUid: 'a' }, async () => {
      throw new Error('not pending');
    }),
  );
  assert.equal(await store.getBalance('u1'), 10000);
  const [latest] = await store.listLedger('u1');
  assert.equal(latest.type, 'topup');
  assert.equal(latest.slipId, 's1');
  assert.equal(latest.transferredThb, 100);
  assert.equal(latest.packId, 'p100');
});

test('recordUsage increments the Bangkok-day stats', async () => {
  const store = createMemoryCreditStore();
  // 2026-12-14T18:30Z is 2026-12-15 01:30 in Bangkok
  const at = new Date('2026-12-14T18:30:00Z');
  await store.recordUsage({ uid: 'u1', role: 'user', feature: 'speak', model: 'm', credits: 40, costThb: 0.1, at });
  await store.recordUsage({ uid: 'o', role: 'owner', feature: 'direct', model: 'm', credits: 0, costThb: 0.05, at });
  // a clone has no measured Gemini cost: its credits count as charged but not toward the multiplier
  await store.recordUsage({ uid: 'u1', role: 'user', feature: 'clone', model: 'm', credits: 1000, costThb: 0, at });
  await store.topup('u1', 10000, { slipId: 's', packId: 'p100', transferredThb: 100, adminUid: 'a', at });
  const [day] = await store.getStats('2026-12-15', '2026-12-15');
  assert.equal(day.day, '2026-12-15');
  assert.equal(day.chargedCredits, 1040);
  assert.equal(day.calls, 3);
  assert.ok(Math.abs(day.costThb - 0.15) < 1e-9);
  assert.ok(Math.abs(day.paidCostThb - 0.1) < 1e-9, 'only calls that charged credits count as paid cost');
  assert.equal(day.paidCredits, 40);
  assert.equal(day.byFeature.speak.credits, 40);
  assert.equal(day.byFeature.direct.calls, 1);
  assert.equal(day.topupThb, 100);
  assert.equal(day.topupCredits, 10000);
  assert.deepEqual(await store.getStats('2026-12-14', '2026-12-14'), []);
});

test('createCreditStore refuses memory fallback in production', () => {
  assert.throws(
    () => createCreditStore({ hasCredentials: false, production: true }),
    /requires Firestore credentials in production/,
  );
  assert.ok(createCreditStore({ hasCredentials: false, production: false }));
});

test('createCreditStore allows memory in production only with an explicit test opt-out', () => {
  assert.ok(createCreditStore({ hasCredentials: false, production: true, allowMemoryInProduction: true }));
});

test('recordUsage tracks bot usage separately without affecting paid multiplier (BL-066)', async () => {
  const store = createMemoryCreditStore();
  const at = new Date('2026-12-15T05:00:00Z');
  await store.recordUsage({ uid: 'u1', role: 'user', feature: 'speak', model: 'm', credits: 40, costThb: 0.1, at });
  await store.recordUsage({ uid: 'bot', role: 'owner', actor: 'bot', source: 'api', feature: 'speak', model: 'm', credits: 0, costThb: 0.25, at });
  await store.recordUsage({ uid: 'bot', role: 'owner', actor: 'bot', source: 'mcp', feature: 'direct', model: 'm2', credits: 0, costThb: 0.05, at });

  const [day] = await store.getStats('2026-12-15', '2026-12-15');
  assert.equal(day.calls, 3);
  assert.equal(day.chargedCredits, 40);
  assert.ok(Math.abs(day.costThb - 0.4) < 1e-9);
  assert.ok(Math.abs(day.paidCostThb - 0.1) < 1e-9);
  assert.equal(day.paidCredits, 40);
  assert.ok(Math.abs((day.botCostThb ?? 0) - 0.3) < 1e-9);
  assert.equal(day.botCalls, 2);
});
