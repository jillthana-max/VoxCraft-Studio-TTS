import test from 'node:test';
import assert from 'node:assert/strict';
import { isIosDevice, saveFile, type SaveFileEnv } from './saveFile';

const blob = new Blob(['x'], { type: 'audio/mpeg' });

function env(over: Partial<SaveFileEnv> & { shareError?: string; canShare?: boolean } = {}) {
  const calls: string[] = [];
  const shared: ShareData[] = [];
  const e: SaveFileEnv = {
    isIos: true,
    nav: {
      canShare: () => over.canShare ?? true,
      share: async (d) => {
        shared.push(d);
        calls.push('share');
        if (over.shareError) throw new DOMException('x', over.shareError);
      },
    },
    download: () => calls.push('download'),
    askForTap: () => calls.push('ask'),
    ...over,
  };
  return { e, calls, shared };
}

test('iPhone opens the share sheet with only the named file', async () => {
  const { e, calls, shared } = env();
  await saveFile(blob, 'เสียง.mp3', e);
  assert.deepEqual(calls, ['share']);
  // A title or text would be saved as a second file
  assert.deepEqual(Object.keys(shared[0]), ['files']);
  assert.equal(shared[0].files?.[0].name, 'เสียง.mp3');
  assert.equal(shared[0].files?.[0].type, 'audio/mpeg');
});

test('other devices keep the normal download', async () => {
  const { e, calls } = env({ isIos: false });
  await saveFile(blob, 'a.mp3', e);
  assert.deepEqual(calls, ['download']);
});

test('an iPhone browser without file sharing falls back to the download', async () => {
  for (const over of [{ canShare: false }, { nav: {} }]) {
    const { e, calls } = env(over);
    await saveFile(blob, 'a.mp3', e);
    assert.deepEqual(calls, ['download']);
  }
});

test('closing the share sheet does nothing more', async () => {
  for (const shareError of ['AbortError', 'InvalidStateError']) {
    const { e, calls } = env({ shareError });
    await saveFile(blob, 'a.mp3', e);
    assert.deepEqual(calls, ['share']);
  }
});

test('when the tap is too old for iOS, it asks for one more tap', async () => {
  const { e, calls } = env({ shareError: 'NotAllowedError' });
  await saveFile(blob, 'a.mp3', e);
  assert.deepEqual(calls, ['share', 'ask']);
});

test('an unexpected share failure still saves the file', async () => {
  const { e, calls } = env({ shareError: 'DataError' });
  await saveFile(blob, 'a.mp3', e);
  assert.deepEqual(calls, ['share', 'download']);
});

test('isIosDevice knows iPhones and iPads that present as a Mac', () => {
  assert.equal(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5), true);
  assert.equal(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true);
  assert.equal(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false);
  assert.equal(isIosDevice('Mozilla/5.0 (Linux; Android 15)', 'Linux armv8l', 5), false);
});
