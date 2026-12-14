import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('voice registry stores, lists per owner and soft-deletes (memory mode)', async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voxcraft-noadc-'));
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.K_SERVICE;
  process.env.APPDATA = emptyDir;
  process.env.HOME = emptyDir;
  process.env.USERPROFILE = emptyDir;

  const reg = await import('./voiceRegistry.ts');
  await reg.registerVoice({ voiceRef: 'voice_r1', ownerUid: 'u1', kind: 'replicated', displayName: 'One', createdAtMs: 1 });
  await reg.registerVoice({ voiceRef: 'voice_r2', ownerUid: 'u1', kind: 'designed', displayName: 'Two', createdAtMs: 2 });
  await reg.registerVoice({ voiceRef: 'voice_r3', ownerUid: 'u2', kind: 'designed', displayName: 'Three', createdAtMs: 3 });

  assert.equal((await reg.getVoice('voice_r1'))?.ownerUid, 'u1');
  assert.equal(await reg.getVoice('voice_missing'), null);
  assert.deepEqual((await reg.listVoicesOwnedBy('u1')).map((v) => v.voiceRef).sort(), ['voice_r1', 'voice_r2']);

  await reg.markVoiceDeleted('voice_r1');
  assert.deepEqual((await reg.listVoicesOwnedBy('u1')).map((v) => v.voiceRef), ['voice_r2']);
  assert.ok((await reg.getVoice('voice_r1'))?.deletedAtMs);
});
