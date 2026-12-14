import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('getBotArchiveSnapshot uses memory when no credentials', async () => {
  // Point every ADC lookup at an empty directory before the module loads.
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voxcraft-noadc-'));
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.K_SERVICE;
  process.env.APPDATA = emptyDir;
  process.env.HOME = emptyDir;
  process.env.USERPROFILE = emptyDir;
  process.env.FIREBASE_PROJECT_ID = 'test-project';

  const { getBotArchiveSnapshot, isCloudArchiveEnabled } = await import('./botArchiveStore.ts');
  assert.equal(isCloudArchiveEnabled(), false);
  const snapshot = await getBotArchiveSnapshot();
  assert.ok(Array.isArray(snapshot.records));
  assert.equal(snapshot.records.length, 0);
});
