import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesignVoiceBody, buildReplicateVoiceBody, extractVoiceRef } from './voicesApi.ts';

test('replicate body puts audio under voice.replicated as flat {mime_type, data}', () => {
  const body = buildReplicateVoiceBody({
    displayName: 'My Voice',
    sourceAudioBase64: 'SRC',
    sourceMimeType: 'audio/webm',
    consentAudioBase64: 'CON',
    consentMimeType: 'audio/wav',
    store: true,
  });
  assert.deepEqual(body, {
    store: true,
    voice: {
      model: 'gemini-3.8-flash-tts',
      type: 'replicated',
      display_name: 'My Voice',
      replicated: {
        source_audio: { mime_type: 'audio/webm', data: 'SRC' },
        consent_audio: { mime_type: 'audio/wav', data: 'CON' },
      },
    },
  });
  // Regression: Gemini rejects these with 400 "Unknown parameter 'source_audio' at 'voice'".
  assert.equal('source_audio' in body.voice, false);
  assert.equal('consent_audio' in body.voice, false);
});

test('design body puts the prompt under voice.prompted.input and sends no unknown fields', () => {
  const body = buildDesignVoiceBody({ displayName: 'Warm', prompt: 'A warm voice', sampleText: 'hi', store: false });
  assert.deepEqual(body, {
    store: false,
    voice: {
      model: 'gemini-3.8-flash-tts',
      type: 'prompted',
      display_name: 'Warm',
      prompted: { input: 'A warm voice' },
    },
  });
});

test('extractVoiceRef reads id (store=true) or key (store=false) and strips voices/ prefix', () => {
  assert.equal(extractVoiceRef({ id: 'voice_abc' }), 'voice_abc');
  assert.equal(extractVoiceRef({ name: 'voices/voice_abc' }), 'voice_abc');
  assert.equal(extractVoiceRef({ key: 'voicekey_xyz' }), 'voicekey_xyz');
  assert.equal(extractVoiceRef({}), '');
  assert.equal(extractVoiceRef(null), '');
});
