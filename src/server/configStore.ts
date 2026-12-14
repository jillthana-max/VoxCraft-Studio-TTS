/**
 * Admin-editable configuration stored server-only in Firestore `config/{key}`
 * (pricing, packs, paymentInfo). Reads are cached for 60 s; saves clear the cache.
 */
import type { Firestore } from 'firebase-admin/firestore';
import {
  DEFAULT_PACKS,
  DEFAULT_PRICING,
  validatePacks,
  validatePricingTable,
  type CreditPack,
  type PricingTable,
} from '../shared/pricing.ts';

export interface ConfigBackend {
  read(key: string): Promise<unknown | null>;
  write(key: string, value: unknown, adminUid?: string): Promise<void>;
}

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

export function createMemoryConfigBackend(): ConfigBackend {
  const m = new Map<string, unknown>();
  return {
    async read(key) {
      return m.has(key) ? structuredClone(m.get(key)) : null;
    },
    async write(key, value) {
      m.set(key, structuredClone(value));
    },
  };
}

export function createFirestoreConfigBackend(db: Firestore): ConfigBackend {
  return {
    async read(key) {
      const snap = await db.collection('config').doc(key).get();
      return snap.exists ? (snap.get('value') ?? null) : null;
    },
    async write(key, value, adminUid) {
      await db.collection('config').doc(key).set({ value, updatedAt: new Date(), updatedBy: adminUid ?? null });
    },
  };
}

const TTL_MS = 60_000;

/** Owner's bank details shown on the top-up page; typed by the owner in admin, never in code. */
export interface PaymentInfo {
  bankName: string;
  accountName: string;
  accountNumber: string;
  promptPayId: string;
  note: string;
}
const PAYMENT_FIELDS = ['bankName', 'accountName', 'accountNumber', 'promptPayId', 'note'] as const;
const EMPTY_PAYMENT: PaymentInfo = { bankName: '', accountName: '', accountNumber: '', promptPayId: '', note: '' };

export function validatePaymentInfo(input: unknown): { ok: true; info: PaymentInfo } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Payment info must be an object.' };
  const info = { ...EMPTY_PAYMENT };
  for (const k of PAYMENT_FIELDS) {
    const v = (input as Record<string, unknown>)[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') return { ok: false, error: `${k} must be text.` };
    const t = v.trim();
    if (t.length > 120) return { ok: false, error: `${k} must be at most 120 characters.` };
    info[k] = t;
  }
  return { ok: true, info };
}

export function createConfigStore(backend: ConfigBackend) {
  const cache = new Map<string, { at: number; value: unknown }>();

  async function cached<T>(key: string, parse: (raw: unknown) => T): Promise<T> {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const value = parse(await backend.read(key));
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  async function save(key: string, value: unknown, adminUid: string) {
    await backend.write(key, value, adminUid);
    cache.delete(key);
  }

  return {
    getPricing(): Promise<PricingTable> {
      return cached('pricing', (raw) => {
        if (raw == null) return structuredClone(DEFAULT_PRICING);
        const v = validatePricingTable(raw);
        if (!v.ok) console.error('[config] Stored pricing is invalid, using defaults:', v.error);
        return v.ok ? v.table : structuredClone(DEFAULT_PRICING);
      });
    },
    async savePricing(input: unknown, adminUid: string): Promise<PricingTable> {
      const v = validatePricingTable(input);
      if (!v.ok) throw new ConfigValidationError(v.error);
      await save('pricing', v.table, adminUid);
      return v.table;
    },
    getPacks(): Promise<CreditPack[]> {
      return cached('packs', (raw) => {
        if (raw == null) return structuredClone(DEFAULT_PACKS);
        const v = validatePacks(raw);
        if (!v.ok) console.error('[config] Stored packs are invalid, using defaults:', v.error);
        return v.ok ? v.packs : structuredClone(DEFAULT_PACKS);
      });
    },
    async savePacks(input: unknown, adminUid: string): Promise<CreditPack[]> {
      const v = validatePacks(input);
      if (!v.ok) throw new ConfigValidationError(v.error);
      await save('packs', v.packs, adminUid);
      return v.packs;
    },
    getPaymentInfo(): Promise<PaymentInfo> {
      return cached('paymentInfo', (raw) => {
        const v = raw == null ? null : validatePaymentInfo(raw);
        return v && v.ok ? v.info : { ...EMPTY_PAYMENT };
      });
    },
    async savePaymentInfo(input: unknown, adminUid: string): Promise<PaymentInfo> {
      const v = validatePaymentInfo(input);
      if (!v.ok) throw new ConfigValidationError(v.error);
      await save('paymentInfo', v.info, adminUid);
      return v.info;
    },
  };
}

export type ConfigStore = ReturnType<typeof createConfigStore>;
