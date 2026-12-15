/**
 * Server-only credit wallets (spec §5.2). Balances change only here, each change is an
 * append-only ledger entry written in the same transaction, and a balance never goes below 0.
 * Firestore: wallets/{uid} {balance}, wallets/{uid}/ledger/{entryId}, usage/{id}, stats/{YYYY-MM-DD}.
 */
import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore, type Transaction } from 'firebase-admin/firestore';
import type { PaidFeature } from '../shared/pricing.ts';
import type { ApiActor } from './apiAccess.ts';
import type { StudioRole } from './authGuard.ts';
import { getBangkokDayKey } from './botArchiveUtils.ts';

export type LedgerType = 'topup' | 'charge' | 'refund_failed_call' | 'admin_adjust' | 'account_deleted';

export interface LedgerEntry {
  id: string;
  type: LedgerType;
  amount: number;
  balanceAfter: number;
  at: Date;
  feature?: PaidFeature;
  model?: string;
  units?: number;
  refundOf?: string;
  slipId?: string;
  packId?: string;
  transferredThb?: number;
  reason?: string;
  adminUid?: string;
}

export interface FeatureStats {
  calls: number;
  credits: number;
  costThb: number;
}

export interface DayStats {
  day: string;
  chargedCredits: number;
  /** Gemini cost of every call (free roles included). */
  costThb: number;
  /** Gemini cost of calls that charged credits — the base of the effective multiplier. */
  paidCostThb: number;
  /** Credits of calls that charged credits AND have a measured cost (clone/design have none). */
  paidCredits: number;
  /** Gemini cost of bot calls (/api/bot/speak + /mcp, owner usage, no credits charged). */
  botCostThb?: number;
  /** Number of fresh Gemini calls made by the bot. */
  botCalls?: number;
  calls: number;
  topupThb: number;
  topupCredits: number;
  byFeature: Record<string, FeatureStats>;
}

export interface UsageRecord {
  uid: string;
  role: StudioRole;
  actor?: ApiActor;
  source?: 'web' | 'api' | 'mcp';
  feature: PaidFeature;
  model: string;
  credits: number;
  costThb: number;
  at?: Date;
}

export interface TopupMeta {
  slipId: string;
  packId: string;
  transferredThb: number;
  adminUid: string;
  at?: Date;
}

/** Runs inside the topup transaction; throwing aborts the topup. tx is null for the memory store. */
export type TopupGuard = (tx: Transaction | null) => Promise<void>;

export interface CreditStore {
  getBalance(uid: string): Promise<number>;
  charge(
    uid: string,
    amount: number,
    meta: { feature: PaidFeature; model?: string; units?: number },
  ): Promise<{ entryId: string; balanceAfter: number }>;
  refund(uid: string, chargeEntryId: string): Promise<{ refunded: boolean; balanceAfter: number }>;
  topup(uid: string, credits: number, meta: TopupMeta, guard?: TopupGuard): Promise<{ entryId: string; balanceAfter: number }>;
  adjust(uid: string, amount: number, reason: string, adminUid: string): Promise<{ entryId: string; balanceAfter: number }>;
  /** Zeroes any remaining balance with an append-only `account_deleted` ledger entry and marks the wallet closed. */
  closeWallet(uid: string): Promise<{ forfeitedCredits: number }>;
  listLedger(uid: string, limit?: number): Promise<LedgerEntry[]>;
  recordUsage(u: UsageRecord): Promise<void>;
  getStats(fromDay: string, toDay: string): Promise<DayStats[]>;
}

export class InsufficientCreditsError extends Error {
  constructor(public required: number, public balance: number) {
    super(`Not enough credits: need ${required}, have ${balance}.`);
    this.name = 'InsufficientCreditsError';
  }
}

export class CreditInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CreditInputError';
  }
}

export function applyLedgerAmount(balance: number, amount: number): number {
  const next = balance + amount;
  if (next < 0) throw new InsufficientCreditsError(-amount, balance);
  return next;
}

function assertPositiveInt(n: number, what: string) {
  if (!Number.isInteger(n) || n <= 0) throw new CreditInputError(`${what} must be a whole number ≥ 1.`);
}

function checkAdjust(amount: number, reason: string) {
  if (!Number.isInteger(amount) || amount === 0) throw new CreditInputError('Amount must be a non-zero whole number.');
  if (typeof reason !== 'string' || reason.trim().length < 3) throw new CreditInputError('A reason of at least 3 characters is required.');
}

const newEntryId = () => `e_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;

function emptyDay(day: string): DayStats {
  return {
    day,
    chargedCredits: 0,
    costThb: 0,
    paidCostThb: 0,
    paidCredits: 0,
    botCostThb: 0,
    botCalls: 0,
    calls: 0,
    topupThb: 0,
    topupCredits: 0,
    byFeature: {},
  };
}

// ---------------------------------------------------------------- memory (tests / local dev)

export function createMemoryCreditStore(): CreditStore {
  const balances = new Map<string, number>();
  const ledgers = new Map<string, LedgerEntry[]>();
  const stats = new Map<string, DayStats>();
  let chain: Promise<unknown> = Promise.resolve();

  // Serialize every operation, the way a transaction would.
  const serial = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  const ledgerOf = (uid: string) => {
    let l = ledgers.get(uid);
    if (!l) ledgers.set(uid, (l = []));
    return l;
  };
  const dayOf = (day: string) => {
    let d = stats.get(day);
    if (!d) stats.set(day, (d = emptyDay(day)));
    return d;
  };
  const append = (uid: string, entry: Omit<LedgerEntry, 'balanceAfter' | 'at'> & { at?: Date }) => {
    const balanceAfter = applyLedgerAmount(balances.get(uid) ?? 0, entry.amount);
    balances.set(uid, balanceAfter);
    ledgerOf(uid).push({ ...entry, at: entry.at ?? new Date(), balanceAfter });
    return { entryId: entry.id, balanceAfter };
  };

  return {
    async getBalance(uid) {
      return balances.get(uid) ?? 0;
    },
    charge(uid, amount, meta) {
      return serial(() => {
        assertPositiveInt(amount, 'Charge');
        return append(uid, { id: newEntryId(), type: 'charge', amount: -amount, ...meta });
      });
    },
    refund(uid, chargeEntryId) {
      return serial(() => {
        const l = ledgerOf(uid);
        const charge = l.find((e) => e.id === chargeEntryId && e.type === 'charge');
        const refundId = `refund_${chargeEntryId}`;
        if (!charge || l.some((e) => e.id === refundId)) return { refunded: false, balanceAfter: balances.get(uid) ?? 0 };
        const r = append(uid, {
          id: refundId,
          type: 'refund_failed_call',
          amount: -charge.amount,
          refundOf: chargeEntryId,
          feature: charge.feature,
        });
        return { refunded: true, balanceAfter: r.balanceAfter };
      });
    },
    topup(uid, credits, meta, guard) {
      return serial(async () => {
        assertPositiveInt(credits, 'Credits');
        if (guard) await guard(null);
        const { at, ...rest } = meta;
        const r = append(uid, { id: newEntryId(), type: 'topup', amount: credits, at, ...rest });
        const d = dayOf(getBangkokDayKey((at ?? new Date()).getTime()));
        d.topupThb += meta.transferredThb;
        d.topupCredits += credits;
        return r;
      });
    },
    adjust(uid, amount, reason, adminUid) {
      return serial(() => {
        checkAdjust(amount, reason);
        return append(uid, { id: newEntryId(), type: 'admin_adjust', amount, reason: reason.trim(), adminUid });
      });
    },
    closeWallet(uid) {
      return serial(() => {
        const balance = balances.get(uid) ?? 0;
        if (balance > 0) {
          append(uid, {
            id: newEntryId(),
            type: 'account_deleted',
            amount: -balance,
            reason: 'Account deleted by user',
          });
        }
        balances.delete(uid);
        return { forfeitedCredits: balance };
      });
    },
    async listLedger(uid, limit = 50) {
      return [...ledgerOf(uid)].reverse().slice(0, limit);
    },
    async recordUsage(u) {
      const d = dayOf(getBangkokDayKey((u.at ?? new Date()).getTime()));
      d.chargedCredits += u.credits;
      d.costThb += u.costThb;
      if (u.credits > 0) d.paidCostThb += u.costThb;
      if (u.credits > 0 && u.costThb > 0) d.paidCredits += u.credits;
      if (u.actor === 'bot') {
        d.botCostThb = (d.botCostThb ?? 0) + u.costThb;
        d.botCalls = (d.botCalls ?? 0) + 1;
      }
      d.calls += 1;
      const f = (d.byFeature[u.feature] ??= { calls: 0, credits: 0, costThb: 0 });
      f.calls += 1;
      f.credits += u.credits;
      f.costThb += u.costThb;
    },
    async getStats(fromDay, toDay) {
      return [...stats.values()].filter((d) => d.day >= fromDay && d.day <= toDay).sort((a, b) => a.day.localeCompare(b.day));
    },
  };
}

// ---------------------------------------------------------------- Firestore

function toEntry(id: string, d: FirebaseFirestore.DocumentData): LedgerEntry {
  const at = d.at instanceof Timestamp ? d.at.toDate() : new Date(d.at ?? 0);
  return { ...(d as LedgerEntry), id, at };
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export function createFirestoreCreditStore(db: Firestore): CreditStore {
  const wallet = (uid: string) => db.collection('wallets').doc(uid);
  const ledger = (uid: string) => wallet(uid).collection('ledger');
  const statsDoc = (at: Date) => db.collection('stats').doc(getBangkokDayKey(at.getTime()));

  /** Reads the wallet, then lets `extra` read more, then writes balance + ledger entry. */
  async function mutate(
    uid: string,
    entryId: string,
    build: (balance: number) => Omit<LedgerEntry, 'id' | 'balanceAfter' | 'at'> | null,
    extra?: (tx: Transaction) => Promise<void>,
    after?: (tx: Transaction, entry: LedgerEntry) => void,
  ): Promise<{ entryId: string; balanceAfter: number; applied: boolean }> {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(wallet(uid));
      const balance = Number(snap.get('balance') ?? 0);
      const fields = build(balance);
      if (!fields) return { entryId, balanceAfter: balance, applied: false };
      if (extra) await extra(tx);
      const balanceAfter = applyLedgerAmount(balance, fields.amount);
      const at = new Date();
      tx.set(wallet(uid), { balance: balanceAfter, updatedAt: at }, { merge: true });
      tx.create(ledger(uid).doc(entryId), stripUndefined({ ...fields, balanceAfter, at }));
      after?.(tx, { ...fields, id: entryId, balanceAfter, at });
      return { entryId, balanceAfter, applied: true };
    });
  }

  return {
    async getBalance(uid) {
      const snap = await wallet(uid).get();
      return Number(snap.get('balance') ?? 0);
    },
    async charge(uid, amount, meta) {
      assertPositiveInt(amount, 'Charge');
      const r = await mutate(uid, newEntryId(), () => ({ type: 'charge', amount: -amount, ...meta }));
      return { entryId: r.entryId, balanceAfter: r.balanceAfter };
    },
    async refund(uid, chargeEntryId) {
      const refundId = `refund_${chargeEntryId}`;
      return db.runTransaction(async (tx) => {
        const [w, c, existing] = await Promise.all([
          tx.get(wallet(uid)),
          tx.get(ledger(uid).doc(chargeEntryId)),
          tx.get(ledger(uid).doc(refundId)),
        ]);
        const balance = Number(w.get('balance') ?? 0);
        if (!c.exists || c.get('type') !== 'charge' || existing.exists) return { refunded: false, balanceAfter: balance };
        const amount = -Number(c.get('amount'));
        const balanceAfter = applyLedgerAmount(balance, amount);
        const at = new Date();
        tx.set(wallet(uid), { balance: balanceAfter, updatedAt: at }, { merge: true });
        tx.create(
          ledger(uid).doc(refundId),
          stripUndefined({ type: 'refund_failed_call', amount, refundOf: chargeEntryId, feature: c.get('feature'), balanceAfter, at }),
        );
        return { refunded: true, balanceAfter };
      });
    },
    async topup(uid, credits, meta, guard) {
      assertPositiveInt(credits, 'Credits');
      const { at: _at, ...rest } = meta;
      const r = await mutate(
        uid,
        newEntryId(),
        () => ({ type: 'topup', amount: credits, ...rest }),
        guard ? (tx) => guard(tx) : undefined,
        (tx, entry) =>
          tx.set(
            statsDoc(entry.at),
            { day: getBangkokDayKey(entry.at.getTime()), topupThb: FieldValue.increment(meta.transferredThb), topupCredits: FieldValue.increment(credits) },
            { merge: true },
          ),
      );
      return { entryId: r.entryId, balanceAfter: r.balanceAfter };
    },
    async adjust(uid, amount, reason, adminUid) {
      checkAdjust(amount, reason);
      const r = await mutate(uid, newEntryId(), () => ({ type: 'admin_adjust', amount, reason: reason.trim(), adminUid }));
      return { entryId: r.entryId, balanceAfter: r.balanceAfter };
    },
    async closeWallet(uid) {
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(wallet(uid));
        if (!snap.exists) return { forfeitedCredits: 0 };
        const balance = Number(snap.get('balance') ?? 0);
        const at = new Date();
        if (balance > 0) {
          const entryId = newEntryId();
          tx.create(
            ledger(uid).doc(entryId),
            stripUndefined({
              type: 'account_deleted' as const,
              amount: -balance,
              balanceAfter: 0,
              reason: 'Account deleted by user',
              at,
            }),
          );
        }
        // Keep append-only ledger intact per docs/rules.md; zero balance and mark closed
        tx.set(wallet(uid), { balance: 0, closedAt: at, updatedAt: at }, { merge: true });
        return { forfeitedCredits: Math.max(0, balance) };
      });
    },
    async listLedger(uid, limit = 50) {
      const snap = await ledger(uid).orderBy('at', 'desc').limit(limit).get();
      return snap.docs.map((d) => toEntry(d.id, d.data()));
    },
    async recordUsage(u) {
      const at = u.at ?? new Date();
      const batch = db.batch();
      batch.create(db.collection('usage').doc(), stripUndefined({ ...u, at }));
      batch.set(
        statsDoc(at),
        {
          day: getBangkokDayKey(at.getTime()),
          chargedCredits: FieldValue.increment(u.credits),
          costThb: FieldValue.increment(u.costThb),
          paidCostThb: FieldValue.increment(u.credits > 0 ? u.costThb : 0),
          paidCredits: FieldValue.increment(u.credits > 0 && u.costThb > 0 ? u.credits : 0),
          botCostThb: FieldValue.increment(u.actor === 'bot' ? u.costThb : 0),
          botCalls: FieldValue.increment(u.actor === 'bot' ? 1 : 0),
          calls: FieldValue.increment(1),
          byFeature: {
            [u.feature]: {
              calls: FieldValue.increment(1),
              credits: FieldValue.increment(u.credits),
              costThb: FieldValue.increment(u.costThb),
            },
          },
        },
        { merge: true },
      );
      await batch.commit();
    },
    async getStats(fromDay, toDay) {
      const snap = await db.collection('stats').where('day', '>=', fromDay).where('day', '<=', toDay).orderBy('day').get();
      return snap.docs.map((d) => ({ ...emptyDay(d.id), ...(d.data() as Partial<DayStats>), day: d.id }));
    },
  };
}

/**
 * allowMemoryInProduction exists only for the local production smoke test
 * (env ALLOW_MEMORY_CREDIT_STORE=true); never set it on Cloud Run.
 */
export function createCreditStore(opts: {
  hasCredentials: boolean;
  production: boolean;
  db?: Firestore;
  allowMemoryInProduction?: boolean;
}): CreditStore {
  if (opts.hasCredentials && opts.db) return createFirestoreCreditStore(opts.db);
  if (opts.production && !opts.allowMemoryInProduction) throw new Error('Credit store requires Firestore credentials in production');
  console.warn('[credits] No Firestore credentials — using an in-memory credit store (local dev only).');
  return createMemoryCreditStore();
}
