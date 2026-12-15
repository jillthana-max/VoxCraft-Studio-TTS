/**
 * Server-only registry of custom voices: `voices/{voiceRef}` in Firestore
 * (in-memory when Google credentials are unavailable, e.g. local dev).
 */
import { getAdminServices } from './botArchiveStore.ts';
import { computePurgeAfterMs, isRetentionExpired } from './consentRetention.ts';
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
    ...(Number(data.purgeAfterMs) > 0 ? { purgeAfterMs: Number(data.purgeAfterMs) } : {}),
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

export async function markVoiceDeleted(voiceRef: string, nowMs = Date.now()): Promise<void> {
  if (!SAFE_REF.test(voiceRef)) return;
  const purgeAfterMs = computePurgeAfterMs(nowMs);
  const services = getAdminServices();
  if (!services) {
    const rec = memory.get(voiceRef);
    if (rec) memory.set(voiceRef, { ...rec, deletedAtMs: nowMs, purgeAfterMs });
    return;
  }
  await services.db.collection(COLLECTION).doc(voiceRef).set({ deletedAtMs: nowMs, purgeAfterMs }, { merge: true });
}

export async function listExpiredDeletedVoices(nowMs = Date.now()): Promise<VoiceRecord[]> {
  const services = getAdminServices();
  if (!services) {
    return [...memory.values()].filter((v) => isRetentionExpired(v, nowMs)).map((v) => ({ ...v }));
  }
  // Query soft-deleted records whose retention window has elapsed (supports legacy docs without purgeAfterMs too)
  const snap = await services.db.collection(COLLECTION).where('deletedAtMs', '>', 0).limit(500).get();
  return snap.docs
    .map((d) => fromDoc(d.data() as Record<string, unknown>))
    .filter((v) => isRetentionExpired(v, nowMs));
}

export async function hardDeleteVoice(voiceRef: string): Promise<void> {
  if (!SAFE_REF.test(voiceRef)) return;
  const services = getAdminServices();
  if (!services) {
    memory.delete(voiceRef);
    return;
  }
  await services.db.collection(COLLECTION).doc(voiceRef).delete();
}
