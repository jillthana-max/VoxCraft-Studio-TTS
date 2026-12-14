import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PACKS, DEFAULT_PRICING } from '../shared/pricing.ts';
import { createConfigStore, createMemoryConfigBackend } from './configStore.ts';

test('getPricing falls back to DEFAULT_PRICING when the doc is missing', async () => {
  const cfg = createConfigStore(createMemoryConfigBackend());
  assert.deepEqual(await cfg.getPricing(), DEFAULT_PRICING);
  assert.deepEqual(await cfg.getPacks(), DEFAULT_PACKS);
});

test('savePricing rejects an invalid table', async () => {
  const cfg = createConfigStore(createMemoryConfigBackend());
  await assert.rejects(() => cfg.savePricing({ ...DEFAULT_PRICING, clone: -5 }, 'admin'));
});

test('savePricing is visible on the next read', async () => {
  const cfg = createConfigStore(createMemoryConfigBackend());
  await cfg.savePricing({ ...DEFAULT_PRICING, clone: 1500 }, 'admin');
  assert.equal((await cfg.getPricing()).clone, 1500);
});

test('a stored table that became invalid falls back to defaults', async () => {
  const backend = createMemoryConfigBackend();
  await backend.write('pricing', { multiplier: 'x' });
  const cfg = createConfigStore(backend);
  assert.deepEqual(await cfg.getPricing(), DEFAULT_PRICING);
});

test('payment info defaults to empty and rejects fields over 120 chars', async () => {
  const cfg = createConfigStore(createMemoryConfigBackend());
  assert.deepEqual(await cfg.getPaymentInfo(), { bankName: '', accountName: '', accountNumber: '', promptPayId: '', note: '' });
  await assert.rejects(() => cfg.savePaymentInfo({ bankName: 'x'.repeat(121) }, 'admin'));
  await assert.rejects(() => cfg.savePaymentInfo({ bankName: 42 }, 'admin'));
  const saved = await cfg.savePaymentInfo({ bankName: ' Test Bank ', accountName: 'Example Co', accountNumber: '000-0-00000-0' }, 'admin');
  assert.equal(saved.bankName, 'Test Bank');
  assert.equal(saved.note, '');
  assert.deepEqual(await cfg.getPaymentInfo(), saved);
});
