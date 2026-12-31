import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chooseTtsBackend, readTtsBackendConfig } from './ttsBackend.ts';

describe('readTtsBackendConfig', () => {
  it('defaults to aistudio when nothing is set', () => {
    assert.deepEqual(readTtsBackendConfig({}), { mode: 'aistudio', project: '', location: 'global' });
  });

  it('treats unknown values as aistudio (never switch silently)', () => {
    assert.equal(readTtsBackendConfig({ TTS_BACKEND: 'vertexx' }).mode, 'aistudio');
    assert.equal(readTtsBackendConfig({ TTS_BACKEND: '' }).mode, 'aistudio');
  });

  it('reads vertex mode, project and location', () => {
    const cfg = readTtsBackendConfig({
      TTS_BACKEND: ' Vertex ',
      TTS_VERTEX_PROJECT: 'proj-1',
      TTS_VERTEX_LOCATION: 'us',
    });
    assert.deepEqual(cfg, { mode: 'vertex', project: 'proj-1', location: 'us' });
  });

  it('falls back to GOOGLE_CLOUD_PROJECT for the project', () => {
    const cfg = readTtsBackendConfig({ TTS_BACKEND: 'vertex', GOOGLE_CLOUD_PROJECT: 'gcp-9' });
    assert.equal(cfg.project, 'gcp-9');
  });
});

describe('chooseTtsBackend', () => {
  const vertex = { mode: 'vertex', project: 'p', location: 'global' } as const;
  const studio = { mode: 'aistudio', project: '', location: 'global' } as const;

  it('uses aistudio when the switch is off', () => {
    assert.equal(chooseTtsBackend(studio, ['Achird']), 'aistudio');
  });

  it('uses vertex for prebuilt and catalog voices', () => {
    assert.equal(chooseTtsBackend(vertex, ['Achird', 'Puck']), 'vertex');
  });

  it('keeps cloned/designed voices on aistudio', () => {
    assert.equal(chooseTtsBackend(vertex, ['voice_m7y20bfgl20x']), 'aistudio');
    assert.equal(chooseTtsBackend(vertex, ['Achird', 'voicekey_abc']), 'aistudio');
  });

  it('falls back to aistudio when vertex has no project', () => {
    assert.equal(chooseTtsBackend({ ...vertex, project: '' }, ['Achird']), 'aistudio');
  });
});
