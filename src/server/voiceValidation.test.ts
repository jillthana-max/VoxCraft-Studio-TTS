import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ConsentAudioStorageError,
  saveConsentAudioStrict,
  validateVoiceDesignPayload,
  validateVoiceReplicatePayload,
} from './voiceValidation.ts';

test('SEC-011: validateVoiceReplicatePayload rejects non-string fields with 400 instead of TypeError', () => {
  assert.equal(validateVoiceReplicatePayload(null).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 123, sourceAudioBase64: 'AA==', consentAudioBase64: 'AA==' }).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 'My Voice', sourceAudioBase64: 12345, consentAudioBase64: 'AA==' }).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 'My Voice', sourceAudioBase64: 'AA==', consentAudioBase64: { raw: 'x' } }).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 'My Voice', sourceAudioBase64: '   ', consentAudioBase64: 'AA==' }).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 'My Voice', sourceAudioBase64: 'AA==', consentAudioBase64: 'AA==', sourceMimeType: 42 }).ok, false);
  assert.equal(validateVoiceReplicatePayload({ displayName: 'My Voice', sourceAudioBase64: 'AA==', consentAudioBase64: 'AA==', consentMimeType: ['audio/wav'] }).ok, false);

  const ok = validateVoiceReplicatePayload({
    displayName: '  My Voice  ',
    sourceAudioBase64: 'AAAA',
    consentAudioBase64: 'BBBB',
    sourceMimeType: 'audio/mp3',
    consentMimeType: 'audio/wav',
    store: false,
    acceptedVoiceCloneVersion: '2026-12-15',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.displayName, 'My Voice');
    assert.equal(ok.data.sourceAudioBase64, 'AAAA');
    assert.equal(ok.data.consentAudioBase64, 'BBBB');
    assert.equal(ok.data.sourceMimeType, 'audio/mp3');
    assert.equal(ok.data.consentMimeType, 'audio/wav');
    assert.equal(ok.data.store, false);
    assert.equal(ok.data.acceptedVoiceCloneVersion, '2026-12-15');
  }
});

test('SEC-011: validateVoiceDesignPayload rejects non-string fields without throwing TypeError', () => {
  assert.equal(validateVoiceDesignPayload({ displayName: 999, prompt: 'warm voice' }).ok, false);
  assert.equal(validateVoiceDesignPayload({ displayName: 'Warm', prompt: { text: 'warm' } }).ok, false);
  assert.equal(validateVoiceDesignPayload({ displayName: 'Warm', prompt: 'warm voice', sampleText: 12345 }).ok, false);
  assert.equal(validateVoiceDesignPayload({ displayName: '   ', prompt: 'warm voice' }).ok, false);

  const ok = validateVoiceDesignPayload({
    displayName: '  Narrator  ',
    prompt: '  Warm Thai narrator  ',
    sampleText: '  สวัสดี  ',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.displayName, 'Narrator');
    assert.equal(ok.data.prompt, 'Warm Thai narrator');
    assert.equal(ok.data.sampleText, 'สวัสดี');
    assert.equal(ok.data.store, true);
  }
});

test('SEC-011: saveConsentAudioStrict throws ConsentAudioStorageError when bucket is missing or save fails', async () => {
  await assert.rejects(
    () =>
      saveConsentAudioStrict({
        bucket: null,
        uid: 'u1',
        voiceRef: 'voice_123',
        base64: Buffer.from('consent').toString('base64'),
        mimeType: 'audio/wav',
      }),
    ConsentAudioStorageError,
  );

  const failingBucket = {
    file: () => ({
      save: async () => {
        throw new Error('GCS unavailable');
      },
    }),
  };

  await assert.rejects(
    () =>
      saveConsentAudioStrict({
        bucket: failingBucket,
        uid: 'u1',
        voiceRef: 'voice_123',
        base64: Buffer.from('consent').toString('base64'),
        mimeType: 'audio/wav',
      }),
    ConsentAudioStorageError,
  );

  await assert.rejects(
    () =>
      saveConsentAudioStrict({
        bucket: failingBucket,
        uid: '../bad',
        voiceRef: 'voice_123',
        base64: Buffer.from('consent').toString('base64'),
      }),
    ConsentAudioStorageError,
  );
});

test('SEC-011: saveConsentAudioStrict stores consent audio and returns storage path', async () => {
  let savedPath = '';
  let savedContentType = '';
  let savedBytes = 0;
  const okBucket = {
    file: (p: string) => ({
      save: async (buf: Buffer, opts: { resumable: boolean; contentType: string }) => {
        savedPath = p;
        savedContentType = opts.contentType;
        savedBytes = buf.length;
      },
    }),
  };

  const path = await saveConsentAudioStrict({
    bucket: okBucket,
    uid: 'user_abc',
    voiceRef: 'voice_xyz',
    base64: Buffer.from('spoken-consent').toString('base64'),
    mimeType: 'audio/mpeg',
  });

  assert.equal(path, 'consent/user_abc/voice_xyz.audio');
  assert.equal(savedPath, 'consent/user_abc/voice_xyz.audio');
  assert.equal(savedContentType, 'audio/mpeg');
  assert.equal(savedBytes, Buffer.from('spoken-consent').length);
});
