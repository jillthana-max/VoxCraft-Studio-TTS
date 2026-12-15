import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryLegalStore,
  validateLegalAcceptPayload,
} from './legalStore.ts';
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  VOICE_CLONE_CONSENT_VERSION,
  buildLegalStatus,
} from '../shared/legal/versions.ts';

test('legalStore records app and voice-clone acceptances per user with timestamps', async () => {
  const store = createMemoryLegalStore();
  assert.equal(await store.get('u1'), null);

  const rec1 = await store.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, 1_700_000_000_000);
  assert.equal(rec1.termsVersion, LEGAL_TERMS_VERSION);
  assert.equal(rec1.termsAcceptedAtMs, 1_700_000_000_000);
  assert.equal(rec1.privacyVersion, LEGAL_PRIVACY_VERSION);
  assert.equal(rec1.voiceCloneVersion, undefined);

  // Other user is unaffected
  assert.equal(await store.get('u2'), null);

  const rec2 = await store.acceptVoiceClone('u1', VOICE_CLONE_CONSENT_VERSION, 1_700_000_005_000);
  assert.equal(rec2.termsVersion, LEGAL_TERMS_VERSION);
  assert.equal(rec2.voiceCloneVersion, VOICE_CLONE_CONSENT_VERSION);
  assert.equal(rec2.voiceCloneAcceptedAtMs, 1_700_000_005_000);

  const status = buildLegalStatus(await store.get('u1'));
  assert.equal(status.needsAppAcceptance, false);
  assert.equal(status.needsVoiceCloneAcceptance, false);
});

test('validateLegalAcceptPayload rejects mismatched or missing versions', () => {
  assert.equal(validateLegalAcceptPayload(null).ok, false);
  assert.equal(validateLegalAcceptPayload({ scope: 'app', termsVersion: 'old', privacyVersion: LEGAL_PRIVACY_VERSION }).ok, false);
  assert.equal(validateLegalAcceptPayload({ scope: 'voice_clone', voiceCloneVersion: 'old' }).ok, false);

  const appOk = validateLegalAcceptPayload({
    scope: 'app',
    termsVersion: LEGAL_TERMS_VERSION,
    privacyVersion: LEGAL_PRIVACY_VERSION,
  });
  assert.equal(appOk.ok, true);

  const vcOk = validateLegalAcceptPayload({
    scope: 'voice_clone',
    voiceCloneVersion: VOICE_CLONE_CONSENT_VERSION,
  });
  assert.equal(vcOk.ok, true);
});

test('legalStore retention marks account deleted and expires after 1 year', async () => {
  const store = createMemoryLegalStore();
  const t0 = 1_700_000_000_000;
  const oneYear = 365 * 24 * 60 * 60 * 1000;
  await store.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, t0);
  await store.markAccountDeleted('u1', t0, oneYear);

  assert.deepEqual(await store.listExpiredDeleted(t0 + oneYear - 1), []);
  const expired = await store.listExpiredDeleted(t0 + oneYear);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].uid, 'u1');

  await store.hardDelete('u1');
  assert.equal(await store.get('u1'), null);
});
