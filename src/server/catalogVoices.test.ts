import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogVoiceResolver, type CatalogPage } from './catalogVoices.ts';

function pages(byLang: Record<string, CatalogPage[]>) {
  const calls: Array<{ lang: string; token: string }> = [];
  const fetchPage = async (lang: string, token: string): Promise<CatalogPage> => {
    calls.push({ lang, token });
    const list = byLang[lang] ?? [{ voices: [] }];
    return list[token ? Number(token) : 0] ?? { voices: [] };
  };
  return { fetchPage, calls };
}

test('resolves a catalog voice id and its gender, across pages', async () => {
  const { fetchPage, calls } = pages({
    'th-TH': [
      { voices: [{ id: 'th-th-podcaster-1', gender: 'female' }], nextPageToken: '1' },
      { voices: [{ id: 'th-th-storyteller-1', gender: 'male' }] },
    ],
  });
  const r = createCatalogVoiceResolver({ fetchPage });
  assert.deepEqual(await r.resolve('th-th-storyteller-1', 'th-TH'), { gender: 'male' });
  assert.equal(calls.length, 2);
});

test('caches a language list so repeat lookups do not call Google again', async () => {
  const { fetchPage, calls } = pages({ 'en-US': [{ voices: [{ id: 'achernar', gender: 'female' }] }] });
  const r = createCatalogVoiceResolver({ fetchPage });
  await r.resolve('achernar', 'en-US');
  await r.resolve('achernar', 'en-US');
  assert.equal(calls.length, 1);
});

test('unknown id returns null (and the negative result is cached too)', async () => {
  const { fetchPage, calls } = pages({ 'en-US': [{ voices: [{ id: 'achernar', gender: 'female' }] }] });
  const r = createCatalogVoiceResolver({ fetchPage });
  assert.equal(await r.resolve('made-up-voice', 'en-US'), null);
  assert.equal(await r.resolve('made-up-voice-2', 'en-US'), null);
  assert.equal(calls.length, 1);
});

test('rejects unsafe ids and malformed language hints without calling Google', async () => {
  const { fetchPage, calls } = pages({});
  const r = createCatalogVoiceResolver({ fetchPage });
  assert.equal(await r.resolve('../etc/passwd', 'th-TH'), null);
  assert.equal(await r.resolve('achernar', ''), null);
  assert.equal(await r.resolve('achernar', 'multilingual'), null);
  assert.equal(await r.resolve('achernar', 'th-TH&type=replicated'), null);
  assert.equal(calls.length, 0);
});

test('list is refreshed after the TTL expires', async () => {
  const { fetchPage, calls } = pages({ 'en-US': [{ voices: [{ id: 'achernar', gender: 'female' }] }] });
  let now = 1_000;
  const r = createCatalogVoiceResolver({ fetchPage, ttlMs: 100, now: () => now });
  await r.resolve('achernar', 'en-US');
  now += 101;
  await r.resolve('achernar', 'en-US');
  assert.equal(calls.length, 2);
});

test('a failed Google call is not cached', async () => {
  let fail = true;
  const fetchPage = async (): Promise<CatalogPage> => {
    if (fail) throw new Error('upstream down');
    return { voices: [{ id: 'achernar', gender: 'female' }] };
  };
  const r = createCatalogVoiceResolver({ fetchPage });
  await assert.rejects(() => r.resolve('achernar', 'en-US'));
  fail = false;
  assert.deepEqual(await r.resolve('achernar', 'en-US'), { gender: 'female' });
});

test('unknown gender values fall back to neutral', async () => {
  const { fetchPage } = pages({ 'en-US': [{ voices: [{ id: 'x1', gender: 'other' }] }] });
  const r = createCatalogVoiceResolver({ fetchPage });
  assert.deepEqual(await r.resolve('x1', 'en-US'), { gender: 'neutral' });
});
