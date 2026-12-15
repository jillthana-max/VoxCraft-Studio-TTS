/**
 * Server-only registry of custom voices: `voices/{voiceRef}` in Firestore
 * (in-memory when Google credentials are unavailable, e.g. local dev).
 */
import { getAdminServices } from './botArchiveStore.ts';
import { VoiceLimitError, type VoiceRecord } from './voiceOwnership.ts';

const COLLECTION = 'voices';
const COUNTERS = 'voiceCounters';
const SAFE_REF = /^[a-zA-Z0-9_-]{1,160}$/;
const memory = new Map<string, VoiceRecord>();
let memoryChain: Promise<unknown> = Promise.resolve();
const memorySerial = <T>(fn: () => Promise<T> | T): Promise<T> => {
  const run = memoryChain.then(fn, fn);
  memoryChain = run.catch(() => undefined);
  return run;
};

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
    await memorySerial(() => {
      memory.set(rec.voiceRef, { ...rec });
    });
    return;
  }
  await services.db.collection(COLLECTION).doc(rec.voiceRef).set({ ...rec });
}

/**
 * Atomically checks that `rec.ownerUid` has fewer than `limit` active voices and registers `rec` (BL-069).
 * Uses a per-user counter doc updated in a Firestore transaction (or serialized in-memory lock).
 */
export async function registerVoiceWithLimit(rec: VoiceRecord, limit: number): Promise<void> {
  if (!SAFE_REF.test(rec.voiceRef)) throw new Error('Invalid voice id.');
  if (!Number.isFinite(limit)) {
    await registerVoice(rec);
    return;
  }
  const services = getAdminServices();
  if (!services) {
    await memorySerial(() => {
      let activeCount = 0;
      for (const v of memory.values()) {
        if (v.ownerUid === rec.ownerUid && !v.deletedAtMs) activeCount += 1;
      }
      if (activeCount >= limit) throw new VoiceLimitError(limit);
      memory.set(rec.voiceRef, { ...rec });
    });
    return;
  }
  const counterRef = services.db.collection(COUNTERS).doc(rec.ownerUid);
  const voiceRef = services.db.collection(COLLECTION).doc(rec.voiceRef);
  await services.db.runTransaction(async (tx) => {
    const counterSnap = await tx.get(counterRef);
    let activeCount: number;
    if (counterSnap.exists) {
      activeCount = Math.max(0, Number(counterSnap.get('activeCount') ?? 0));
    } else {
      const existing = await tx.get(services.db.collection(COLLECTION).where('ownerUid', '==', rec.ownerUid));
      activeCount = existing.docs.filter((d) => !(Number(d.get('deletedAtMs')) > 0)).length;
    }
    if (activeCount >= limit) {
      throw new VoiceLimitError(limit);
    }
    tx.set(counterRef, { activeCount: activeCount + 1, updatedAt: Date.now() }, { merge: true });
    tx.create(voiceRef, { ...rec });
  });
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
    await memorySerial(() => {
      const rec = memory.get(voiceRef);
      if (rec) memory.set(voiceRef, { ...rec, deletedAtMs: now });
    });
    return;
  }
  const docRef = services.db.collection(COLLECTION).doc(voiceRef);
  await services.db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists || Number(snap.get('deletedAtMs')) > 0) return;
    const ownerUid = String(snap.get('ownerUid') ?? '');
    const counterRef = ownerUid ? services.db.collection(COUNTERS).doc(ownerUid) : null;
    const counterSnap = counterRef ? await tx.get(counterRef) : null;
    tx.set(docRef, { deletedAtMs: now }, { merge: true });
    if (counterRef && counterSnap?.exists) {
      const next = Math.max(0, Number(counterSnap.get('activeCount') ?? 0) - 1);
      tx.set(counterRef, { activeCount: next, updatedAt: now }, { merge: true });
    }
  });
}
