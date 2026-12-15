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

  await reg.markVoiceDeleted('voice_r1', 1_700_000_000_000);
  assert.deepEqual((await reg.listVoicesOwnedBy('u1')).map((v) => v.voiceRef), ['voice_r2']);
  const deletedRec = await reg.getVoice('voice_r1');
  assert.equal(deletedRec?.deletedAtMs, 1_700_000_000_000);
  assert.equal(deletedRec?.purgeAfterMs, 1_700_000_000_000 + 365 * 24 * 60 * 60 * 1000);

  // Not expired before 1 year; expired at 1 year
  const before = await reg.listExpiredDeletedVoices(1_700_000_000_000 + 365 * 24 * 60 * 60 * 1000 - 1);
  assert.equal(before.some((v) => v.voiceRef === 'voice_r1'), false);
  const after = await reg.listExpiredDeletedVoices(1_700_000_000_000 + 365 * 24 * 60 * 60 * 1000);
  assert.equal(after.some((v) => v.voiceRef === 'voice_r1'), true);

  await reg.hardDeleteVoice('voice_r1');
  assert.equal(await reg.getVoice('voice_r1'), null);
});

test('claimVoiceIfUnregistered never overwrites an existing registration (memory mode)', async () => {
  const reg = await import('./voiceRegistry.ts');
  await reg.registerVoice({ voiceRef: 'voice_c1', ownerUid: 'creator', kind: 'replicated', displayName: 'C', createdAtMs: 1 });
  const claimed = await reg.claimVoiceIfUnregistered({ voiceRef: 'voice_c1', ownerUid: 'boss', kind: 'replicated', displayName: 'C', createdAtMs: 2 });
  assert.equal(claimed, false);
  assert.equal((await reg.getVoice('voice_c1'))?.ownerUid, 'creator');
  const fresh = await reg.claimVoiceIfUnregistered({ voiceRef: 'voice_c2', ownerUid: 'boss', kind: 'designed', displayName: 'D', createdAtMs: 3 });
  assert.equal(fresh, true);
  assert.equal((await reg.getVoice('voice_c2'))?.ownerUid, 'boss');
});
