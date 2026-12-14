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

test('stored speech can be found again by its request fingerprint (memory mode)', async () => {
  const store = await import('./botArchiveStore.ts');
  const usage = { model: 'gemini-3.8-flash-tts', action: 'generate' as const, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.001, estimatedCostThb: 0.03, timestamp: Date.now() };
  const before = await store.getBotUsageLedger();
  const { id } = await store.recordBotSpeechArchive({
    text: 'hello', voiceUsed: 'Kore', modelUsed: 'gemini-3.8-flash-tts', language: 'th', emotion: 'natural', style: '',
    format: 'mp3', mimeType: 'audio/mpeg', durationSec: 1, buffer: Buffer.from('abc'), source: 'api', usage,
    requestHash: 'speak_hash_1',
  });
  const hit = await store.findReusableBotSpeech('speak_hash_1');
  assert.ok(hit);
  assert.equal(hit.archiveId, id);
  assert.equal(hit.buffer.toString(), 'abc');
  assert.equal(hit.speech.voiceUsed, 'Kore');
  assert.equal(await store.findReusableBotSpeech('speak_hash_other'), null);
  const after = await store.getBotUsageLedger();
  assert.equal(after.daySpeakCalls, before.daySpeakCalls + 1);
});

test('direct results are cached by fingerprint and charged once (memory mode)', async () => {
  const store = await import('./botArchiveStore.ts');
  const usage = { model: 'gemini-4-hydrogen', action: 'direct' as const, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.001, estimatedCostThb: 0.03, timestamp: Date.now() };
  const result = { directorNotes: 'n', segments: [], usage };
  const before = await store.getBotUsageLedger();
  assert.equal(await store.findCachedBotDirect('direct_hash_1'), null);
  await store.saveBotDirect({ hash: 'direct_hash_1', result, source: 'mcp' });
  assert.deepEqual(await store.findCachedBotDirect('direct_hash_1'), result);
  const after = await store.getBotUsageLedger();
  assert.equal(after.dayDirectCalls, before.dayDirectCalls + 1);
});
