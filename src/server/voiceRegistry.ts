/**
 * Server-only registry of custom voices: `voices/{voiceRef}` in Firestore
 * (in-memory when Google credentials are unavailable, e.g. local dev).
 */
import { getAdminServices } from './botArchiveStore.ts';
import type { VoiceRecord } from './voiceOwnership.ts';

const COLLECTION = 'voices';
const SAFE_REF = /^[a-zA-Z0-9_-]{1,160}$/;
const memory = new Map<string, VoiceRecord>();

function fromDoc(data: Record<string, unknown>): VoiceRecord {
  return {
    voiceRef: String(data.voiceRef ?? ''),
    ownerUid: String(data.ownerUid ?? ''),
    kind: data.kind === 'designed' ? 'designed' : 'replicated',
    displayName: String(data.displayName ?? ''),
    createdAtMs: Number(data.createdAtMs) || 0,
    ...(typeof data.consentStoragePath === 'string' ? { consentStoragePath: data.consentStoragePath } : {}),
    ...(Number(data.deletedAtMs) > 0 ? { deletedAtMs: Number(data.deletedAtMs) } : {}),
  };
}

export async function getVoice(voiceRef: string): Promise<VoiceRecord | null> {
  if (!SAFE_REF.test(voiceRef)) return null;
  const services = getAdminServices();
  if (!services) return memory.get(voiceRef) ?? null;
  const snap = await services.db.collection(COLLECTION).doc(voiceRef).get();
  return snap.exists ? fromDoc(snap.data() as Record<string, unknown>) : null;
}

export async function registerVoice(rec: VoiceRecord): Promise<void> {
  if (!SAFE_REF.test(rec.voiceRef)) throw new Error('Invalid voice id.');
  const services = getAdminServices();
  if (!services) {
    memory.set(rec.voiceRef, { ...rec });
    return;
  }
  await services.db.collection(COLLECTION).doc(rec.voiceRef).set({ ...rec });
}

/** Registers only if no record exists (legacy auto-claim); never overwrites. Returns true when it claimed. */
export async function claimVoiceIfUnregistered(rec: VoiceRecord): Promise<boolean> {
  if (!SAFE_REF.test(rec.voiceRef)) return false;
  const services = getAdminServices();
  if (!services) {
    if (memory.has(rec.voiceRef)) return false;
    memory.set(rec.voiceRef, { ...rec });
    return true;
  }
  try {
    await services.db.collection(COLLECTION).doc(rec.voiceRef).create({ ...rec });
    return true;
  } catch (err) {
    // ALREADY_EXISTS (code 6): someone registered it first — keep theirs
    if ((err as { code?: number }).code === 6) return false;
    throw err;
  }
}

export async function listVoicesOwnedBy(uid: string): Promise<VoiceRecord[]> {
  const services = getAdminServices();
  const all = services
    ? (await services.db.collection(COLLECTION).where('ownerUid', '==', uid).get()).docs.map((d) =>
        fromDoc(d.data() as Record<string, unknown>),
      )
    : [...memory.values()].filter((v) => v.ownerUid === uid);
  return all.filter((v) => !v.deletedAtMs);
}

export async function markVoiceDeleted(voiceRef: string): Promise<void> {
  if (!SAFE_REF.test(voiceRef)) return;
  const now = Date.now();
  const services = getAdminServices();
  if (!services) {
    const rec = memory.get(voiceRef);
    if (rec) memory.set(voiceRef, { ...rec, deletedAtMs: now });
    return;
  }
  await services.db.collection(COLLECTION).doc(voiceRef).set({ deletedAtMs: now }, { merge: true });
}
