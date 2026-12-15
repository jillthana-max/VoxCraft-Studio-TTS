/**
 * Charge-before-call (spec §5.3): role `user` pays credits before the Gemini call and gets a
 * refund if it fails. Owner, trusted and the transitional bot key are free. Usage cost is
 * recorded for every caller so the admin summary can compare revenue with Gemini cost.
 */
import type { Response } from 'express';
import type { PaidFeature } from '../shared/pricing.ts';
import type { StudioRole } from './authGuard.ts';
import type { CreditStore } from './creditStore.ts';
import { InsufficientCreditsError } from './creditStore.ts';

export interface BillingActor {
  uid: string;
  role: StudioRole;
  actor: 'user' | 'bot';
}

export interface Quote {
  credits: number;
  feature: PaidFeature;
  model: string;
  units: number;
}

export function isFreeRole(a: { role: StudioRole; actor: 'user' | 'bot' }): boolean {
  return a.actor === 'bot' || a.role === 'owner' || a.role === 'trusted';
}

export async function withCharge<T>(
  deps: { store: CreditStore },
  actor: BillingActor,
  quote: Quote,
  run: () => Promise<T>,
): Promise<{ result: T; charged: number; balance: number | null }> {
  const free = isFreeRole(actor);
  let chargeId: string | null = null;
  let balance: number | null = null;
  if (!free) {
    const c = await deps.store.charge(actor.uid, quote.credits, {
      feature: quote.feature,
      model: quote.model,
      units: quote.units,
    });
    chargeId = c.entryId;
    balance = c.balanceAfter;
  }

  let result: T;
  try {
    result = await run();
  } catch (err) {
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
  try {
    await deps.store.recordUsage({
      uid: actor.uid,
      role: actor.role,
      actor: actor.actor,
      feature: quote.feature,
      model: quote.model,
      credits: charged,
      costThb: Number((result as { usage?: { estimatedCostThb?: number } } | null)?.usage?.estimatedCostThb) || 0,
    });
  } catch (err) {
    console.error('[credits] Could not record usage:', err instanceof Error ? err.message : err);
  }
  return { result, charged, balance };
}

export function sendInsufficientCredits(res: Response, err: InsufficientCreditsError) {
  res.status(402).json({
    code: 'INSUFFICIENT_CREDITS',
    required: err.required,
    balance: err.balance,
    error: `Not enough credits: this needs ${err.required}, you have ${err.balance}.`,
  });
}
