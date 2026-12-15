import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createMemoryApiKeyStore } from './apiKeyStore.ts';
import { createApiKeyRouter } from './apiKeyRoutes.ts';

async function withServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('POST/GET/DELETE /api/keys manages only the caller keys and exposes secret once', async () => {
  const keys = createMemoryApiKeyStore();
  let currentUser = { uid: 'uid-alice', email: 'alice@example.com', role: 'user' as const };

  await withServer(
    (app) => {
      app.use((_req, res, next) => {
        res.locals.authUser = currentUser;
        next();
      });
      app.use('/api/keys', createApiKeyRouter({ keys, getMcpUrl: () => 'https://voxcraft.example.com/mcp' }));
    },
    async (base) => {
      // Create key as Alice
      const createRes = await fetch(`${base}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'OpenBot Home', dailyCreditLimit: 2000 }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { secret: string; key: { id: string; prefix: string; dailyCreditLimit: number } };
      assert.ok(created.secret.startsWith('vxk_'));
      assert.equal(created.key.dailyCreditLimit, 2000);

      // List as Alice: no secret or keyHash returned
      const listRes = await fetch(`${base}/api/keys`);
      assert.equal(listRes.status, 200);
      const listData = (await listRes.json()) as { keys: Array<Record<string, unknown>>; mcpUrl: string };
      assert.equal(listData.mcpUrl, 'https://voxcraft.example.com/mcp');
      assert.equal(listData.keys.length, 1);
      assert.equal('secret' in listData.keys[0], false);
      assert.equal('keyHash' in listData.keys[0], false);

      // Switch to Bob: sees 0 keys and cannot revoke Alice's key
      currentUser = { uid: 'uid-bob', email: 'bob@example.com', role: 'user' };
      const bobList = (await (await fetch(`${base}/api/keys`)).json()) as { keys: unknown[] };
      assert.equal(bobList.keys.length, 0);

      const bobDel = await fetch(`${base}/api/keys/${created.key.id}`, { method: 'DELETE' });
      assert.equal(bobDel.status, 404);

      // Switch back to Alice: can revoke her key
      currentUser = { uid: 'uid-alice', email: 'alice@example.com', role: 'user' };
      const aliceDel = await fetch(`${base}/api/keys/${created.key.id}`, { method: 'DELETE' });
      assert.equal(aliceDel.status, 200);
      assert.equal(await keys.verifyKey(created.secret), null);
    },
  );
});

test('POST and PATCH /api/keys/:id manage naturalVoiceTags with owner-only auth and validation', async () => {
  const keys = createMemoryApiKeyStore();
  let currentUser = { uid: 'uid-alice', email: 'alice@example.com', role: 'user' as const };

  await withServer(
    (app) => {
      app.use((_req, res, next) => {
        res.locals.authUser = currentUser;
        next();
      });
      app.use('/api/keys', createApiKeyRouter({ keys, getMcpUrl: () => 'https://voxcraft.example.com/mcp' }));
    },
    async (base) => {
      // Create with restricted tags
      const createRes = await fetch(`${base}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'OpenBot Quiet', naturalVoiceTags: ['breath', 'sigh'] }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        secret: string;
        key: { id: string; naturalVoiceTags: string[] };
      };
      assert.deepEqual(created.key.naturalVoiceTags, ['breath', 'sigh']);

      // Invalid tag on POST -> 400
      const badCreate = await fetch(`${base}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad', naturalVoiceTags: ['breath', 'scream'] }),
      });
      assert.equal(badCreate.status, 400);

      // Owner updates tags via PATCH -> 200, never returns secret or keyHash
      const patchRes = await fetch(`${base}/api/keys/${created.key.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naturalVoiceTags: ['breath'] }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as { key: Record<string, unknown> };
      assert.deepEqual(patched.key.naturalVoiceTags, ['breath']);
      assert.equal('secret' in patched, false);
      assert.equal('secret' in patched.key, false);
      assert.equal('keyHash' in patched.key, false);

      // Empty array (pauses only) is accepted on PATCH
      const emptyPatch = await fetch(`${base}/api/keys/${created.key.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naturalVoiceTags: [] }),
      });
      assert.equal(emptyPatch.status, 200);
      assert.deepEqual(((await emptyPatch.json()) as { key: { naturalVoiceTags: string[] } }).key.naturalVoiceTags, []);

      // Invalid tag or missing field on PATCH -> 400
      const badPatch = await fetch(`${base}/api/keys/${created.key.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naturalVoiceTags: ['whisper'] }),
      });
      assert.equal(badPatch.status, 400);

      const missingPatch = await fetch(`${base}/api/keys/${created.key.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(missingPatch.status, 400);

      // Other user cannot PATCH Alice's key -> 404
      currentUser = { uid: 'uid-bob', email: 'bob@example.com', role: 'user' };
      const bobPatch = await fetch(`${base}/api/keys/${created.key.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naturalVoiceTags: ['laugh'] }),
      });
      assert.equal(bobPatch.status, 404);
    },
  );
});
