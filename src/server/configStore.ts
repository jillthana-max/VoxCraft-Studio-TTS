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
  };
}

export type ConfigStore = ReturnType<typeof createConfigStore>;
