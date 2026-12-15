/**
 * Current versions of legal documents and consent agreements.
 * Bump any version string below when material terms change — the server and UI
 * will automatically prompt users to accept the updated version.
 */
export const LEGAL_TERMS_VERSION = '2026-12-15-draft';
export const LEGAL_PRIVACY_VERSION = '2026-12-15-draft';
export const VOICE_CLONE_CONSENT_VERSION = '2026-12-15-draft';

export const IS_LEGAL_DRAFT = true;

export interface LegalAcceptanceSnapshot {
  termsVersion: string | null;
  termsAcceptedAtMs: number | null;
  privacyVersion: string | null;
  privacyAcceptedAtMs: number | null;
  voiceCloneVersion: string | null;
  voiceCloneAcceptedAtMs: number | null;
}

export interface LegalStatusPayload {
  isDraft: boolean;
  currentTermsVersion: string;
  currentPrivacyVersion: string;
  currentVoiceCloneVersion: string;
  accepted: LegalAcceptanceSnapshot;
  needsAppAcceptance: boolean;
  needsVoiceCloneAcceptance: boolean;
}

export function isAppLegalAccepted(
  accepted: Partial<Pick<LegalAcceptanceSnapshot, 'termsVersion' | 'privacyVersion'>> | null | undefined,
  currentTerms = LEGAL_TERMS_VERSION,
  currentPrivacy = LEGAL_PRIVACY_VERSION,
): boolean {
  if (!accepted) return false;
  return accepted.termsVersion === currentTerms && accepted.privacyVersion === currentPrivacy;
}

export function isVoiceCloneConsentAccepted(
  accepted: Partial<Pick<LegalAcceptanceSnapshot, 'voiceCloneVersion'>> | null | undefined,
  currentVoiceClone = VOICE_CLONE_CONSENT_VERSION,
): boolean {
  if (!accepted) return false;
  return accepted.voiceCloneVersion === currentVoiceClone;
}

export function buildLegalStatus(
  accepted: Partial<LegalAcceptanceSnapshot> | null | undefined,
  versions = {
    terms: LEGAL_TERMS_VERSION,
    privacy: LEGAL_PRIVACY_VERSION,
    voiceClone: VOICE_CLONE_CONSENT_VERSION,
  },
): LegalStatusPayload {
  const snap: LegalAcceptanceSnapshot = {
    termsVersion: accepted?.termsVersion ?? null,
    termsAcceptedAtMs: accepted?.termsAcceptedAtMs ?? null,
    privacyVersion: accepted?.privacyVersion ?? null,
    privacyAcceptedAtMs: accepted?.privacyAcceptedAtMs ?? null,
    voiceCloneVersion: accepted?.voiceCloneVersion ?? null,
    voiceCloneAcceptedAtMs: accepted?.voiceCloneAcceptedAtMs ?? null,
  };
  return {
    isDraft: IS_LEGAL_DRAFT,
    currentTermsVersion: versions.terms,
    currentPrivacyVersion: versions.privacy,
    currentVoiceCloneVersion: versions.voiceClone,
    accepted: snap,
    needsAppAcceptance: !isAppLegalAccepted(snap, versions.terms, versions.privacy),
    needsVoiceCloneAcceptance: !isVoiceCloneConsentAccepted(snap, versions.voiceClone),
  };
}
