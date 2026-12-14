import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { DEFAULT_PACKS } from '../shared/pricing.ts';
import { createConfigStore, createMemoryConfigBackend } from './configStore.ts';
import { createMemoryCreditStore } from './creditStore.ts';
import { createCreditRouter } from './creditRoutes.ts';
import { createMemorySlipRepo, createSlipService } from './slipStore.ts';

test('slip uploads are limited to 5 per 10 minutes per user', async () => {
  const credits = createMemoryCreditStore();
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((_req, res, next) => {
    res.locals.authUser = { uid: 'u1', email: 'u1@example.com', role: 'user', actor: 'user' };
    next();
  });
  app.use(
    '/api/credits',
    createCreditRouter({
      credits,
      config: createConfigStore(createMemoryConfigBackend()),
      slips: createSlipService({ repo: createMemorySlipRepo(), credits, getPacks: async () => DEFAULT_PACKS }),
    }),
  );
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/credits/slips`;
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // not an image: refused with 400, but each attempt still counts toward the limit
        body: JSON.stringify({ packId: 'p100', imageBase64: Buffer.from('junk').toString('base64'), mimeType: 'image/png' }),
      });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses.slice(0, 5), [400, 400, 400, 400, 400]);
    assert.equal(statuses[5], 429);
  } finally {
    server.close();
  }
});
