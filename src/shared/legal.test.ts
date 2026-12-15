import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  VOICE_CLONE_CONSENT_VERSION,
  buildLegalStatus,
  isAppLegalAccepted,
  isVoiceCloneConsentAccepted,
} from './legal/versions.ts';
import { TERMS_OF_SERVICE_TH } from './legal/terms.ts';
import { PRIVACY_POLICY_TH } from './legal/privacy.ts';

test('draft legal documents are clearly marked as draft and match current versions', () => {
  assert.equal(TERMS_OF_SERVICE_TH.isDraft, true);
  assert.equal(PRIVACY_POLICY_TH.isDraft, true);
  assert.equal(TERMS_OF_SERVICE_TH.version, LEGAL_TERMS_VERSION);
  assert.equal(PRIVACY_POLICY_TH.version, LEGAL_PRIVACY_VERSION);
  assert.match(TERMS_OF_SERVICE_TH.draftBannerTh, /ฉบับร่าง/);
  assert.match(PRIVACY_POLICY_TH.draftBannerTh, /ฉบับร่าง/);
  assert.ok(TERMS_OF_SERVICE_TH.sections.length >= 5);
  assert.ok(PRIVACY_POLICY_TH.sections.length >= 5);
});

test('acceptance helpers require exact match with current version and re-prompt on bump', () => {
  assert.equal(isAppLegalAccepted(null), false);
  assert.equal(isAppLegalAccepted({ termsVersion: LEGAL_TERMS_VERSION, privacyVersion: null }), false);
  assert.equal(
    isAppLegalAccepted({ termsVersion: LEGAL_TERMS_VERSION, privacyVersion: LEGAL_PRIVACY_VERSION }),
    true,
  );
  // Version bump invalidates older acceptance
  assert.equal(
    isAppLegalAccepted(
      { termsVersion: LEGAL_TERMS_VERSION, privacyVersion: LEGAL_PRIVACY_VERSION },
      '2027-01-01',
      LEGAL_PRIVACY_VERSION,
    ),
    false,
  );

  assert.equal(isVoiceCloneConsentAccepted(null), false);
  assert.equal(isVoiceCloneConsentAccepted({ voiceCloneVersion: 'old-version' }), false);
  assert.equal(isVoiceCloneConsentAccepted({ voiceCloneVersion: VOICE_CLONE_CONSENT_VERSION }), true);
});

test('buildLegalStatus reports needsAppAcceptance and needsVoiceCloneAcceptance accurately', () => {
  const fresh = buildLegalStatus(null);
  assert.equal(fresh.needsAppAcceptance, true);
  assert.equal(fresh.needsVoiceCloneAcceptance, true);

  const appOnly = buildLegalStatus({
    termsVersion: LEGAL_TERMS_VERSION,
    termsAcceptedAtMs: 1000,
    privacyVersion: LEGAL_PRIVACY_VERSION,
    privacyAcceptedAtMs: 1000,
  });
  assert.equal(appOnly.needsAppAcceptance, false);
  assert.equal(appOnly.needsVoiceCloneAcceptance, true);

  const both = buildLegalStatus({
    termsVersion: LEGAL_TERMS_VERSION,
    termsAcceptedAtMs: 1000,
    privacyVersion: LEGAL_PRIVACY_VERSION,
    privacyAcceptedAtMs: 1000,
    voiceCloneVersion: VOICE_CLONE_CONSENT_VERSION,
    voiceCloneAcceptedAtMs: 2000,
  });
  assert.equal(both.needsAppAcceptance, false);
  assert.equal(both.needsVoiceCloneAcceptance, false);
});
