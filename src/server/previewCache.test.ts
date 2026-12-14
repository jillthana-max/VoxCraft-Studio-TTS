import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrCreatePreview, previewObjectPath } from './previewCache.ts';

function fakeDeps() {
  const objects = new Map<string, Buffer>();
  let synthCalls = 0;
  return {
    objects,
    get synthCalls() {
      return synthCalls;
    },
    deps: {
      read: async (p: string) => objects.get(p) ?? null,
      write: async (p: string, wav: Buffer) => {
        objects.set(p, wav);
      },
      synth: async () => {
        synthCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return { wav: Buffer.from('RIFFwav'), usage: { estimatedCostThb: 0.01 } };
      },
    },
  };
}

test('previewObjectPath for prebuilt and custom voices', () => {
  assert.equal(previewObjectPath('Kore', 'th', 'female'), 'voice-previews/prebuilt/Kore_th_female_v2.wav');
  assert.equal(previewObjectPath('voice_abc', 'th', 'neutral', 'uid1'), 'voice-previews/custom/uid1/voice_abc_th_neutral_v2.wav');
});

test('previewObjectPath rejects path traversal', () => {
  assert.throws(() => previewObjectPath('../x', 'th', 'female'));
  assert.throws(() => previewObjectPath('Kore', 'th/..', 'female'));
  assert.throws(() => previewObjectPath('voice_abc', 'th', 'neutral', '../other'));
});

test('concurrent misses synthesize once', async () => {
  const f = fakeDeps();
  const [a, b] = await Promise.all([
    getOrCreatePreview(f.deps, 'voice-previews/prebuilt/Kore_th_female_v2.wav', 'Kore', 'hello'),
    getOrCreatePreview(f.deps, 'voice-previews/prebuilt/Kore_th_female_v2.wav', 'Kore', 'hello'),
  ]);
  assert.equal(f.synthCalls, 1);
  assert.deepEqual(a.wav, b.wav);
  assert.equal(a.cached, false);
});

test('cache hit does not synthesize', async () => {
  const f = fakeDeps();
  f.objects.set('p.wav', Buffer.from('cached'));
  const r = await getOrCreatePreview(f.deps, 'p.wav', 'Kore', 'hello');
  assert.equal(f.synthCalls, 0);
  assert.equal(r.cached, true);
  assert.equal(r.wav.toString(), 'cached');
});

test('a failed synthesis is not cached and can be retried', async () => {
  const f = fakeDeps();
  let fail = true;
  const deps = {
    ...f.deps,
    synth: async () => {
      if (fail) throw new Error('down');
      return { wav: Buffer.from('ok'), usage: { estimatedCostThb: 0 } };
    },
  };
  await assert.rejects(() => getOrCreatePreview(deps, 'p.wav', 'Kore', 'hi'));
  fail = false;
  const r = await getOrCreatePreview(deps, 'p.wav', 'Kore', 'hi');
  assert.equal(r.wav.toString(), 'ok');
});
