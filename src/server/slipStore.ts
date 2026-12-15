/**
 * Slip top-up (spec §5.5, method ก: owner approves by hand). The server reads the slip QR and
 * claims `slipRefs/{sha256}` with create semantics, so one slip can never be used twice — even
 * after rejection. Approval flips the slip status inside the same transaction as the topup.
 */
import { randomUUID } from 'node:crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { CreditPack } from '../shared/pricing.ts';
import type { CreditStore } from './creditStore.ts';
import { readSlipQr, slipRefKey } from './slipQr.ts';

export type SlipStatus = 'pending' | 'approved' | 'rejected';

export interface SlipDoc {
  id: string;
  uid: string;
  email: string;
  packId: string;
  packThb: number;
  packCredits: number;
  status: SlipStatus;
  qrReadable: boolean;
  qrKey: string | null;
  imagePath: string;
  mime: string;
  createdAt: Date;
  decidedAt?: Date;
  decidedBy?: string;
  transferredThb?: number;
  creditsGranted?: number;
  rejectReason?: string;
}

export type SlipErrorCode =
  | 'UNKNOWN_PACK'
  | 'TOO_MANY_PENDING'
  | 'SLIP_DUPLICATE'
  | 'SLIP_NOT_PENDING'
  | 'SLIP_NOT_FOUND'
  | 'BAD_IMAGE'
  | 'BAD_INPUT';

const STATUS: Record<SlipErrorCode, number> = {
  UNKNOWN_PACK: 400,
  TOO_MANY_PENDING: 429,
  SLIP_DUPLICATE: 409,
  SLIP_NOT_PENDING: 409,
  SLIP_NOT_FOUND: 404,
  BAD_IMAGE: 400,
  BAD_INPUT: 400,
};

export class SlipError extends Error {
  status: number;
  constructor(public code: SlipErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'SlipError';
    this.status = STATUS[code];
  }
}

/** Pluggable check (spec §5.5.5): `manual` leaves slips pending; slipok/easyslip can auto-approve later. */
export interface SlipVerifier {
  name: string;
  check(slip: SlipDoc): Promise<{ decision: 'pending' }>;
}
export const manualVerifier: SlipVerifier = { name: 'manual', check: async () => ({ decision: 'pending' }) };

export const MAX_PENDING_SLIPS = 3;
export const MAX_SLIP_BYTES = 8 * 1024 * 1024;

export interface SlipRepo {
  /** Create-only claim; false when the key already exists. */
  claimRef(qrKey: string, slipId: string, uid: string): Promise<boolean>;
  releaseRef(qrKey: string): Promise<void>;
  saveImage(path: string, image: Buffer, mime: string): Promise<void>;
  create(slip: SlipDoc, maxPending?: number): Promise<void>;
  get(id: string): Promise<SlipDoc | null>;
  listByUid(uid: string): Promise<SlipDoc[]>;
  /** Paginated scan of all slips owned by `uid` (used by `purgeUserSlips` so >200 slips are never missed, SEC-007). */
  listByUidBatch?(uid: string, cursor?: unknown, limit?: number): Promise<{ items: SlipDoc[]; nextCursor: unknown | null }>;
  listByStatus(status: SlipStatus): Promise<SlipDoc[]>;
  /** Inside a transaction (tx null for memory): require pending + uid, then apply patch. */
  decide(tx: Transaction | null, id: string, uid: string, patch: Partial<SlipDoc>): Promise<void>;
  /** Deletes a slip document (used for pending/rejected slips on account deletion). */
  deleteDoc(id: string): Promise<void>;
  /** Removes PII (email, imagePath) from an approved slip while keeping accounting totals. */
  anonymizeApproved(id: string): Promise<void>;
  /** Deletes a slip image from storage; ignores missing files. */
  deleteImage(path: string): Promise<boolean>;
  /** Deletes the per-user `slipCounters/{uid}` doc during full account deletion (BL-044 + BL-069). */
  deleteCounter(uid: string): Promise<void>;
}

const newest = (a: SlipDoc, b: SlipDoc) => b.createdAt.getTime() - a.createdAt.getTime();

export function createSlipService(deps: {
  repo: SlipRepo;
  credits: CreditStore;
  getPacks: () => Promise<CreditPack[]>;
  verifier?: SlipVerifier;
}) {
  const { repo, credits } = deps;
  const verifier = deps.verifier ?? manualVerifier;

  return {
    async submitSlip(input: { uid: string; email: string; packId: string; image: Buffer; mime: string }): Promise<SlipDoc> {
      const pack = (await deps.getPacks()).find((p) => p.id === input.packId);
      if (!pack) throw new SlipError('UNKNOWN_PACK', 'Unknown pack.');
      if (input.mime !== 'image/jpeg' && input.mime !== 'image/png') throw new SlipError('BAD_IMAGE', 'Only JPEG and PNG slips are accepted.');
      if (input.image.length === 0 || input.image.length > MAX_SLIP_BYTES) throw new SlipError('BAD_IMAGE', 'Slip image must be at most 8 MB.');
      const pending = (await repo.listByUid(input.uid)).filter((s) => s.status === 'pending');
      if (pending.length >= MAX_PENDING_SLIPS) throw new SlipError('TOO_MANY_PENDING', 'You already have 3 slips waiting for review.');

      let qrText: string | null;
      try {
        qrText = readSlipQr(input.image, input.mime);
      } catch (err) {
        throw new SlipError('BAD_IMAGE', err instanceof Error ? err.message : 'Unreadable image.');
      }

      const id = `s_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
      const qrKey = qrText ? slipRefKey(qrText) : null;
      if (qrKey && !(await repo.claimRef(qrKey, id, input.uid))) {
        throw new SlipError('SLIP_DUPLICATE', 'This slip has already been submitted.');
      }
      const slip: SlipDoc = {
        id,
        uid: input.uid,
        email: input.email,
        packId: pack.id,
        packThb: pack.thb,
        packCredits: pack.credits,
        status: 'pending',
        qrReadable: Boolean(qrKey),
        qrKey,
        imagePath: `slips/${input.uid}/${id}.${input.mime === 'image/png' ? 'png' : 'jpg'}`,
        mime: input.mime,
        createdAt: new Date(),
      };
      let imageSaved = false;
      try {
        await repo.saveImage(slip.imagePath, input.image, input.mime);
        imageSaved = true;
        await repo.create(slip, MAX_PENDING_SLIPS);
      } catch (err) {
        if (imageSaved) await repo.deleteImage(slip.imagePath).catch(() => undefined);
        if (qrKey) await repo.releaseRef(qrKey).catch(() => undefined);
        throw err;
      }
      await verifier.check(slip);
      return slip;
    },

    async listSlips(q: { uid?: string; status?: SlipStatus; limit?: number }): Promise<SlipDoc[]> {
      const rows = q.uid ? await repo.listByUid(q.uid) : await repo.listByStatus(q.status ?? 'pending');
      return rows.filter((s) => !q.status || s.status === q.status).sort(newest).slice(0, q.limit ?? 100);
    },

    getSlip: (id: string) => repo.get(id),

    async approveSlip(input: { slipId: string; adminUid: string; transferredThb: number; credits: number }): Promise<SlipDoc> {
      if (!Number.isFinite(input.transferredThb) || input.transferredThb <= 0 || input.transferredThb > 1_000_000) {
        throw new SlipError('BAD_INPUT', 'Transferred amount must be a positive number.');
      }
      if (!Number.isInteger(input.credits) || input.credits <= 0 || input.credits > 100_000_000) {
        throw new SlipError('BAD_INPUT', 'Credits must be a whole number ≥ 1.');
      }
      const slip = await repo.get(input.slipId);
      if (!slip) throw new SlipError('SLIP_NOT_FOUND', 'Slip not found.');
      if (slip.status !== 'pending') throw new SlipError('SLIP_NOT_PENDING', 'This slip was already decided.');
      const patch: Partial<SlipDoc> = {
        status: 'approved',
        decidedAt: new Date(),
        decidedBy: input.adminUid,
        transferredThb: input.transferredThb,
        creditsGranted: input.credits,
      };
      await credits.topup(
        slip.uid,
        input.credits,
        { slipId: slip.id, packId: slip.packId, transferredThb: input.transferredThb, adminUid: input.adminUid },
        (tx) => repo.decide(tx, slip.id, slip.uid, patch),
      );
      return { ...slip, ...patch };
    },

    async rejectSlip(input: { slipId: string; adminUid: string; reason: string }): Promise<SlipDoc> {
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (reason.length < 3 || reason.length > 300) throw new SlipError('BAD_INPUT', 'A reason of 3–300 characters is required.');
      const slip = await repo.get(input.slipId);
      if (!slip) throw new SlipError('SLIP_NOT_FOUND', 'Slip not found.');
      const patch: Partial<SlipDoc> = { status: 'rejected', decidedAt: new Date(), decidedBy: input.adminUid, rejectReason: reason };
      await repo.decide(null, slip.id, slip.uid, patch);
      return { ...slip, ...patch };
    },

    /**
     * Applies slip retention policy on account deletion (BL-044):
     * - Delete all slip images in Storage for this user (removes bank/name PII in photos).
     * - Delete pending & rejected slip docs.
     * - Anonymize approved slip docs (remove email/imagePath, keep accounting totals).
     * - Keep `slipRefs/{sha256}` hashes permanently to prevent slip reuse.
     */
    async purgeUserSlips(
      uid: string,
      batchSize = 200,
    ): Promise<{ deletedSlips: number; anonymizedSlips: number; deletedImages: number }> {
      let deletedSlips = 0;
      let anonymizedSlips = 0;
      let deletedImages = 0;

      const processBatch = async (batch: SlipDoc[]) => {
        for (const slip of batch) {
          if (slip.uid !== uid) continue;
          if (slip.imagePath) {
            const removed = await repo.deleteImage(slip.imagePath);
            if (removed) deletedImages += 1;
          }
          if (slip.status === 'approved') {
            await repo.anonymizeApproved(slip.id);
            anonymizedSlips += 1;
          } else {
            await repo.deleteDoc(slip.id);
            deletedSlips += 1;
          }
        }
      };

      if (repo.listByUidBatch) {
        let cursor: unknown = undefined;
        // Loop across pages until no slips remain (SEC-007); guard against accidental infinite loops
        for (let page = 0; page < 10_000; page += 1) {
          const { items, nextCursor } = await repo.listByUidBatch(uid, cursor, batchSize);
          if (items.length === 0) break;
          await processBatch(items);
          if (!nextCursor) break;
          cursor = nextCursor;
        }
      } else {
        await processBatch(await repo.listByUid(uid));
      }

      await repo.deleteCounter(uid);
      return { deletedSlips, anonymizedSlips, deletedImages };
    },
  };
}

export type SlipService = ReturnType<typeof createSlipService>;

// ---------------------------------------------------------------- memory repo (tests / local dev)

export function createMemorySlipRepo(): SlipRepo & { images: Map<string, Buffer>; deletedCounters: Set<string> } {
  const refs = new Map<string, string>();
  const slips = new Map<string, SlipDoc>();
  const images = new Map<string, Buffer>();
  const deletedCounters = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    images,
    deletedCounters,
    async claimRef(key, slipId) {
      if (refs.has(key)) return false;
      refs.set(key, slipId);
      return true;
    },
    async releaseRef(key) {
      refs.delete(key);
    },
    async saveImage(path, image) {
      images.set(path, image);
    },
    create(slip, maxPending) {
      return serial(() => {
        if (maxPending !== undefined) {
          let pendingCount = 0;
          for (const s of slips.values()) {
            if (s.uid === slip.uid && s.status === 'pending') pendingCount += 1;
          }
          if (pendingCount >= maxPending) {
            throw new SlipError('TOO_MANY_PENDING', `You already have ${maxPending} slips waiting for review.`);
          }
        }
        slips.set(slip.id, { ...slip });
      });
    },
    async get(id) {
      const s = slips.get(id);
      return s ? { ...s } : null;
    },
    async listByUid(uid) {
      return [...slips.values()].filter((s) => s.uid === uid).map((s) => ({ ...s }));
    },
    async listByUidBatch(uid, cursor, limit = 200) {
      const afterId = typeof cursor === 'string' ? cursor : undefined;
      const matching = [...slips.values()]
        .filter((s) => s.uid === uid && (!afterId || s.id > afterId))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const slice = matching.slice(0, limit).map((s) => ({ ...s }));
      const nextCursor = matching.length > limit && slice.length > 0 ? slice[slice.length - 1].id : null;
      return { items: slice, nextCursor };
    },
    async listByStatus(status) {
      return [...slips.values()].filter((s) => s.status === status).map((s) => ({ ...s }));
    },
    decide(_tx, id, uid, patch) {
      return serial(() => {
        const s = slips.get(id);
        if (!s || s.uid !== uid) throw new SlipError('SLIP_NOT_FOUND', 'Slip not found.');
        if (s.status !== 'pending') throw new SlipError('SLIP_NOT_PENDING', 'This slip was already decided.');
        slips.set(id, { ...s, ...patch });
      });
    },
    async deleteDoc(id) {
      slips.delete(id);
    },
    async anonymizeApproved(id) {
      const s = slips.get(id);
      if (s) slips.set(id, { ...s, email: '[deleted]', imagePath: '' });
    },
    async deleteImage(path) {
      return images.delete(path);
    },
    deleteCounter(uid) {
      return serial(() => {
        deletedCounters.add(uid);
      });
    },
  };
}

// ---------------------------------------------------------------- Firestore + Storage repo

type Bucket = {
  file(path: string): {
    save(data: Buffer, opts: object): Promise<unknown>;
    delete?(opts?: { ignoreNotFound?: boolean }): Promise<unknown>;
  };
};

function fromDoc(d: FirebaseFirestore.DocumentData): SlipDoc {
  const toDate = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === 'function' ? (v as { toDate: () => Date }).toDate() : (v as Date));
  return { ...(d as SlipDoc), createdAt: toDate(d.createdAt), ...(d.decidedAt ? { decidedAt: toDate(d.decidedAt) } : {}) };
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export function createFirestoreSlipRepo(db: Firestore, bucket: Bucket): SlipRepo {
  const slips = db.collection('slips');
  const refs = db.collection('slipRefs');
  const counters = db.collection('slipCounters');
  return {
    async claimRef(key, slipId, uid) {
      try {
        await refs.doc(key).create({ slipId, uid, at: new Date() });
        return true;
      } catch (err) {
        if ((err as { code?: number }).code === 6) return false; // ALREADY_EXISTS
        throw err;
      }
    },
    async releaseRef(key) {
      await refs.doc(key).delete();
    },
    async saveImage(path, image, mime) {
      await bucket.file(path).save(image, { resumable: false, contentType: mime });
    },
    async create(slip, maxPending) {
      if (maxPending === undefined) {
        await slips.doc(slip.id).create(clean(slip));
        return;
      }
      const counterRef = counters.doc(slip.uid);
      await db.runTransaction(async (tx) => {
        const counterSnap = await tx.get(counterRef);
        let pendingCount: number;
        if (counterSnap.exists) {
          pendingCount = Math.max(0, Number(counterSnap.get('pendingCount') ?? 0));
        } else {
          // Seed from existing pending slips for accounts created before counters existed.
          const existing = await tx.get(slips.where('uid', '==', slip.uid));
          pendingCount = existing.docs.filter((d) => d.get('status') === 'pending').length;
        }
        if (pendingCount >= maxPending) {
          throw new SlipError('TOO_MANY_PENDING', `You already have ${maxPending} slips waiting for review.`);
        }
        tx.set(counterRef, { pendingCount: pendingCount + 1, updatedAt: new Date() }, { merge: true });
        tx.create(slips.doc(slip.id), clean(slip));
      });
    },
    async get(id) {
      const snap = await slips.doc(id).get();
      return snap.exists ? fromDoc(snap.data()!) : null;
    },
    async listByUid(uid) {
      const snap = await slips.where('uid', '==', uid).limit(200).get();
      return snap.docs.map((d) => fromDoc(d.data()));
    },
    async listByUidBatch(uid, cursor, limit = 200) {
      let query = slips.where('uid', '==', uid).limit(limit);
      if (cursor) {
        query = query.startAfter(cursor as FirebaseFirestore.QueryDocumentSnapshot);
      }
      const snap = await query.get();
      const items = snap.docs.map((d) => fromDoc(d.data()));
      const nextCursor = snap.docs.length === limit ? snap.docs[snap.docs.length - 1] : null;
      return { items, nextCursor };
    },
    async listByStatus(status) {
      const snap = await slips.where('status', '==', status).limit(500).get();
      return snap.docs.map((d) => fromDoc(d.data()));
    },
    async decide(tx, id, uid, patch) {
      const counterRef = counters.doc(uid);
      const apply = async (t: Transaction) => {
        const [snap, counterSnap] = await Promise.all([t.get(slips.doc(id)), t.get(counterRef)]);
        if (!snap.exists || snap.get('uid') !== uid) throw new SlipError('SLIP_NOT_FOUND', 'Slip not found.');
        if (snap.get('status') !== 'pending') throw new SlipError('SLIP_NOT_PENDING', 'This slip was already decided.');
        t.update(slips.doc(id), clean(patch));
        if (counterSnap.exists) {
          const next = Math.max(0, Number(counterSnap.get('pendingCount') ?? 0) - 1);
          t.set(counterRef, { pendingCount: next, updatedAt: new Date() }, { merge: true });
        }
      };
      if (tx) await apply(tx);
      else await db.runTransaction(apply);
    },
    async deleteDoc(id) {
      await slips.doc(id).delete();
    },
    async anonymizeApproved(id) {
      await slips.doc(id).set({ email: '[deleted]', imagePath: '', anonymizedAt: new Date() }, { merge: true });
    },
    async deleteImage(path) {
      if (!path.startsWith('slips/')) return false;
      const f = bucket.file(path);
      if (typeof f.delete !== 'function') return false;
      try {
        await f.delete({ ignoreNotFound: true });
        return true;
      } catch (err) {
        const code = (err as { code?: number }).code;
        if (code === 404) return false;
        throw err;
      }
    },
    async deleteCounter(uid) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
      await counters.doc(uid).delete();
    },
  };
}
