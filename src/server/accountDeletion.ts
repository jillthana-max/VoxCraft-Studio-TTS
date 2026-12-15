/**
 * Full self-service account & data deletion (BL-044, BL-041):
 * Strictly scoped to the authenticated caller's `uid` — never accepts a target uid from the request.
 *
 * Deletion order:
 * 1. User history docs (`users/{uid}/recordings`) & generated audio (`users/{uid}/audio/*`)
 * 2. User profile & subcollections (`users/{uid}/meta`, `favorites`, `customVoices`, `users/{uid}`)
 * 3. Custom voices owned by `uid`: delete at Gemini + delete previews + soft-delete in `voices`
 *    (consent audio & voice evidence kept for 1 year per BL-041, then purged automatically)
 * 4. Slips per retention policy: delete all slip images, delete pending/rejected docs,
 *    anonymize approved docs, keep `slipRefs` hashes permanently
 * 5. Personal API keys (if any exist)
 * 6. Credit wallet: zero remaining balance via `account_deleted` ledger entry (append-only ledger preserved)
 * 7. Legal acceptance record: marked deleted with 1-year retention before auto-purge
 * 8. Firebase Auth user (last step so retries remain possible if an earlier step failed)
 */
import type { VoiceRecord } from './voiceOwnership.ts';

const SAFE_UID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface AccountDeletionDeps {
  deleteUserHistoryAndProfile(uid: string): Promise<{ deletedDocs: number; deletedAudioFiles: number }>;
  /** Deletes all bot archive records, `bot-audio/*` files, and owner-scoped direct cache entries (SEC-007). */
  deleteUserBotArchive?(uid: string): Promise<{
    deletedRecords: number;
    deletedAudioFiles: number;
    deletedDirectCache: number;
  }>;
  listVoicesOwnedBy(uid: string): Promise<VoiceRecord[]>;
  deleteGeminiVoice(voiceRef: string): Promise<void>;
  deleteVoicePreviews(uid: string): Promise<void>;
  markVoiceDeleted(voiceRef: string, nowMs: number): Promise<void>;
  /** Deletes the per-user `voiceCounters/{uid}` doc (BL-069). */
  deleteVoiceCounter?(uid: string): Promise<void>;
  purgeUserSlips(uid: string): Promise<{ deletedSlips: number; anonymizedSlips: number; deletedImages: number }>;
  /** Deletes any personal API keys belonging to `uid`. */
  deleteUserApiKeys?(uid: string): Promise<number>;
  closeWallet(uid: string): Promise<{ forfeitedCredits: number }>;
  markLegalDeleted(uid: string, nowMs: number): Promise<void>;
  deleteAuthUser(uid: string): Promise<void>;
}

export interface AccountDeletionResult {
  uid: string;
  deletedAtMs: number;
  deletedProfileDocs: number;
  deletedAudioFiles: number;
  deletedBotRecords: number;
  deletedBotAudioFiles: number;
  deletedBotDirectCache: number;
  deletedVoices: number;
  retainedConsentVoices: number;
  deletedSlips: number;
  anonymizedSlips: number;
  deletedSlipImages: number;
  deletedApiKeys: number;
  forfeitedCredits: number;
  authUserDeleted: boolean;
}

export async function deleteUserAccount(
  uid: string,
  deps: AccountDeletionDeps,
  nowMs = Date.now(),
): Promise<AccountDeletionResult> {
  if (!SAFE_UID.test(uid)) {
    throw new Error('Invalid uid for account deletion.');
  }

  // 1 & 2. History, generated audio, profile & subcollections strictly under users/{uid}
  const profile = await deps.deleteUserHistoryAndProfile(uid);

  // 2b. Bot archive records, bot-audio/* files, and owner-scoped director cache (SEC-007)
  const botArchive = deps.deleteUserBotArchive
    ? await deps.deleteUserBotArchive(uid)
    : { deletedRecords: 0, deletedAudioFiles: 0, deletedDirectCache: 0 };

  // 3. Voices owned by uid: remove at Gemini & previews, keep consent evidence for 1 year (BL-041)
  const voices = await deps.listVoicesOwnedBy(uid);
  let deletedVoices = 0;
  let retainedConsentVoices = 0;
  for (const voice of voices) {
    // Defense in depth: never touch another user's voice
    if (voice.ownerUid !== uid) continue;
    await deps.deleteGeminiVoice(voice.voiceRef);
    await deps.markVoiceDeleted(voice.voiceRef, nowMs);
    deletedVoices += 1;
    if (voice.consentStoragePath || voice.kind === 'replicated') {
      retainedConsentVoices += 1;
    }
  }
  await deps.deleteVoicePreviews(uid);
  if (deps.deleteVoiceCounter) {
    await deps.deleteVoiceCounter(uid);
  }

  // 4. Slips per retention policy
  const slips = await deps.purgeUserSlips(uid);

  // 5. Personal API keys (if collection exists)
  const deletedApiKeys = deps.deleteUserApiKeys ? await deps.deleteUserApiKeys(uid) : 0;

  // 6. Credit wallet (remaining credits forfeited; append-only ledger preserved)
  const wallet = await deps.closeWallet(uid);

  // 7. Legal acceptance evidence (retained 1 year, then purged by retention cleanup)
  await deps.markLegalDeleted(uid, nowMs);

  // 8. Firebase Auth user (final step)
  await deps.deleteAuthUser(uid);

  return {
    uid,
    deletedAtMs: nowMs,
    deletedProfileDocs: profile.deletedDocs,
    deletedAudioFiles: profile.deletedAudioFiles,
    deletedBotRecords: botArchive.deletedRecords,
    deletedBotAudioFiles: botArchive.deletedAudioFiles,
    deletedBotDirectCache: botArchive.deletedDirectCache,
    deletedVoices,
    retainedConsentVoices,
    deletedSlips: slips.deletedSlips,
    anonymizedSlips: slips.anonymizedSlips,
    deletedSlipImages: slips.deletedImages,
    deletedApiKeys,
    forfeitedCredits: wallet.forfeitedCredits,
    authUserDeleted: true,
  };
}
