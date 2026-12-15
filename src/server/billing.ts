/**
 * Charge-before-call (spec §5.3): role `user` pays credits before the Gemini call and gets a
 * refund if it fails. Owner, trusted and the transitional bot key are free. Usage cost is
 * recorded for every caller so the admin summary can compare revenue with Gemini cost.
 */
import type { Response } from 'express';
import type { PaidFeature } from '../shared/pricing.ts';
import type { ApiActor } from './apiAccess.ts';
import {
  KeyDailyLimitError,
  KeyDailyRequestLimitError,
  ServiceKeyCapError,
  type ApiKeyKind,
  type ApiKeyStore,
} from './apiKeyStore.ts';
import type { StudioRole } from './authGuard.ts';
import type { CreditStore } from './creditStore.ts';
import { InsufficientCreditsError } from './creditStore.ts';

export interface BillingActor {
  uid: string;
  role: StudioRole;
  actor: ApiActor;
  apiKey?: {
    id: string;
    name: string;
    kind: ApiKeyKind;
    dailyCreditLimit: number | null;
  };
  /** Credits counted toward a personal key's dailyCreditLimit (defaults to quote.credits). */
  dailyLimitCredits?: number;
}

export interface Quote {
  credits: number;
  feature: PaidFeature;
  model: string;
  units: number;
}

export function isFreeRole(a: { role: StudioRole; actor: ApiActor }): boolean {
  return a.actor === 'bot' || a.actor === 'service_key' || a.role === 'owner' || a.role === 'trusted';
}

export async function withCharge<T>(
  deps: { store: CreditStore; apiKeys?: ApiKeyStore },
  actor: BillingActor,
  quote: Quote,
  run: () => Promise<T>,
): Promise<{ result: T; charged: number; balance: number | null; chargeId: string | null; rollback: (() => Promise<void>) | null }> {
  const free = isFreeRole(actor);

  // 1. Service key daily THB cost cap check (spec §5.12)
  if (actor.actor === 'service_key' && actor.apiKey && deps.apiKeys) {
    await deps.apiKeys.checkServiceKeyCap(actor.apiKey.id);
  }

  // 2. Personal key optional daily credit limit reservation (spec §5.7)
  let reservedDayKey: string | null = null;
  let reservedCredits = 0;
  if (actor.actor === 'personal_key' && actor.apiKey?.dailyCreditLimit != null && deps.apiKeys) {
    const limitUnits = actor.dailyLimitCredits ?? quote.credits;
    if (limitUnits > 0) {
      const r = await deps.apiKeys.reserveDailyCredits(actor.apiKey.id, limitUnits);
      reservedDayKey = r.dayKey;
      reservedCredits = limitUnits;
    }
  }

  // 3. Wallet charge before call
  let chargeId: string | null = null;
  let balance: number | null = null;
  if (!free) {
    try {
      const c = await deps.store.charge(actor.uid, quote.credits, {
        feature: quote.feature,
        model: quote.model,
        units: quote.units,
      });
      chargeId = c.entryId;
      balance = c.balanceAfter;
    } catch (chargeErr) {
      if (reservedDayKey && actor.apiKey && deps.apiKeys) {
        await deps.apiKeys.releaseDailyCredits(actor.apiKey.id, reservedCredits, reservedDayKey).catch(() => {});
      }
      throw chargeErr;
    }
  }

  let result: T;
  try {
    result = await run();
  } catch (err) {
    if (reservedDayKey && actor.apiKey && deps.apiKeys) {
      await deps.apiKeys.releaseDailyCredits(actor.apiKey.id, reservedCredits, reservedDayKey).catch(() => {});
    }
    if (chargeId) {
      try {
        await deps.store.refund(actor.uid, chargeId);
      } catch (refundErr) {
        // Refund is idempotent; log so the admin can retry/adjust by hand.
        console.error(
          `[credits] REFUND FAILED uid=${actor.uid} charge=${chargeId}:`,
          refundErr instanceof Error ? refundErr.message : refundErr,
        );
      }
    }
    throw err;
  }

  const charged = free ? 0 : quote.credits;
  const costThb = Number((result as { usage?: { estimatedCostThb?: number } } | null)?.usage?.estimatedCostThb) || 0;
  try {
    await deps.store.recordUsage({
      uid: actor.uid,
      role: actor.actor === 'service_key' ? 'owner' : actor.role,
      actor: actor.actor,
      feature: quote.feature,
      model: quote.model,
      credits: charged,
      costThb,
    });
  } catch (err) {
    console.error('[credits] Could not record usage:', err instanceof Error ? err.message : err);
  }

  // 4. Service key cost tracking + 80% daily cap alert (spec §5.12)
  if (actor.actor === 'service_key' && actor.apiKey && deps.apiKeys) {
    try {
      const tracked = await deps.apiKeys.recordServiceKeyCost(actor.apiKey.id, costThb);
      if (tracked.crossed80) {
        const pct = Math.round((tracked.dayCostThb / tracked.dailyCostCapThb) * 100);
        console.warn(
          `[service-key] ALERT 80% daily cap reached for "${actor.apiKey.name}" (${actor.apiKey.id}): ฿${tracked.dayCostThb.toFixed(2)} / ฿${tracked.dailyCostCapThb.toFixed(2)} (${pct}%)`,
        );
      }
    } catch (err) {
      console.error('[service-key] Could not record service key cost:', err instanceof Error ? err.message : err);
    }
  }

  let rolledBack = false;
  const rollback: (() => Promise<void>) | null =
    chargeId || (reservedDayKey && reservedCredits > 0 && actor.apiKey && deps.apiKeys)
      ? async () => {
          if (rolledBack) return;
          rolledBack = true;
          if (reservedDayKey && reservedCredits > 0 && actor.apiKey && deps.apiKeys) {
            await deps.apiKeys.releaseDailyCredits(actor.apiKey.id, reservedCredits, reservedDayKey).catch(() => {});
          }
          if (chargeId) {
            await deps.store.refund(actor.uid, chargeId);
          }
        }
      : null;

  return { result, charged, balance, chargeId, rollback };
}

export function sendKeyLimitError(res: Response, err: unknown): boolean {
  if (err instanceof KeyDailyLimitError) {
    res.status(429).json({
      code: 'KEY_DAILY_CREDIT_LIMIT',
      limit: err.limit,
      used: err.used,
      required: err.required,
      error: err.message,
    });
    return true;
  }
  if (err instanceof KeyDailyRequestLimitError) {
    res.status(429).json({
      code: 'API_KEY_DAILY_REQUEST_LIMIT',
      limit: err.limit,
      used: err.used,
      scope: err.scope,
      error: err.message,
    });
    return true;
  }
  if (err instanceof ServiceKeyCapError) {
    res.status(429).json({
      code: 'SERVICE_KEY_DAILY_CAP_REACHED',
      capThb: err.capThb,
      usedThb: err.usedThb,
      error: err.message,
    });
    return true;
  }
  return false;
}

export function sendInsufficientCredits(res: Response, err: InsufficientCreditsError) {
  res.status(402).json({
    code: 'INSUFFICIENT_CREDITS',
    required: err.required,
    balance: err.balance,
    error: `Not enough credits: this needs ${err.required}, you have ${err.balance}.`,
  });
}
