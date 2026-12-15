/**
 * Who may use which voice. Prebuilt Gemini voices: everyone. Custom (cloned/designed)
 * voices: only the account that created them. Custom voices created before the registry
 * existed ("legacy", not registered): only the studio owner.
 */
import type { StudioRole } from './authGuard.ts';
import { isCustomVoiceId } from './ttsPayload.ts';

export interface VoiceRecord {
  voiceRef: string;
  ownerUid: string;
  kind: 'replicated' | 'designed';
  displayName: string;
  createdAtMs: number;
  consentStoragePath?: string;
  deletedAtMs?: number;
  /** Timestamp after which consent evidence + record may be hard-deleted (1 year after deletedAtMs). */
  purgeAfterMs?: number;
}

export function collectVoiceRefs(payload: { voiceRef?: string; secondaryVoiceRef?: string; mode?: string }): string[] {
  const refs = [payload.voiceRef];
  if (payload.mode === 'dual') refs.push(payload.secondaryVoiceRef);
  return refs.map((r) => (typeof r === 'string' ? r.trim() : '')).filter(Boolean);
}

export async function checkVoiceAccess(
  refs: string[],
  actor: { uid: string; role: StudioRole },
  lookup: (ref: string) => Promise<VoiceRecord | null>,
): Promise<{ ok: true } | { ok: false; voiceRef: string }> {
  for (const ref of refs) {
    if (!isCustomVoiceId(ref)) continue;
    const rec = await lookup(ref);
    if (!rec) {
      if (actor.role !== 'owner') return { ok: false, voiceRef: ref };
      continue;
    }
    if (rec.deletedAtMs || rec.ownerUid !== actor.uid) return { ok: false, voiceRef: ref };
  }
  return { ok: true };
}

export class VoiceNotAllowedError extends Error {
  constructor(readonly voiceRef: string) {
    super(`Voice "${voiceRef}" belongs to another account or was deleted.`);
    this.name = 'VoiceNotAllowedError';
  }
}

export class VoiceRegistrationError extends Error {
  constructor() {
    super('The voice was created but could not be saved to your account. It was removed; please try again.');
    this.name = 'VoiceRegistrationError';
  }
}

export class VoiceLimitError extends Error {
  readonly code = 'VOICE_LIMIT';
  constructor(readonly limit: number) {
    super(`Voice limit reached (${limit}). Delete a voice first.`);
    this.name = 'VoiceLimitError';
  }
}

/**
 * After Gemini created a voice, record its owner. A voice left unregistered would be
 * invisible to its creator and later claimable by the studio owner, so retry and,
 * if it still fails, delete the voice at Gemini.
 */
export async function finalizeVoiceCreation(
  register: () => Promise<void>,
  rollback: () => Promise<void>,
  attempts = 2,
): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      await register();
      return;
    } catch (err) {
      if (err instanceof VoiceLimitError) {
        await rollback().catch((rbErr) => console.error('[voices] rollback failed:', rbErr));
        throw err;
      }
      console.error(`[voices] registration attempt ${i + 1} failed:`, err instanceof Error ? err.message : err);
    }
  }
  await rollback().catch((err) => console.error('[voices] rollback failed:', err));
  throw new VoiceRegistrationError();
}

export const DEFAULT_VOICE_LIMIT = 5;

export function voiceLimitFor(role: StudioRole, env: NodeJS.ProcessEnv): number {
  if (role === 'owner') return Infinity;
  const n = Number(env.VOICE_LIMIT_PER_USER);
  return env.VOICE_LIMIT_PER_USER && Number.isInteger(n) && n >= 0 ? n : DEFAULT_VOICE_LIMIT;
}
