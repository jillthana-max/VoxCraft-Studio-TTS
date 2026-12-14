/**
 * /api/credits — the signed-in user's own wallet and slip top-ups (spec §5.5).
 * Mounted after the /api auth gate; the bot key is refused there (apiAccess `account`).
 */
import express from 'express';
import { createSlidingWindowLimiter, type StudioRole } from './authGuard.ts';
import { isFreeRole } from './billing.ts';
import type { ConfigStore } from './configStore.ts';
import type { CreditStore } from './creditStore.ts';
import { asyncRoute } from './processGuards.ts';
import { MAX_SLIP_BYTES, SlipError, type SlipDoc, type SlipService } from './slipStore.ts';

type AuthUser = { uid: string; email: string; role: StudioRole; actor: 'user' | 'bot' };

/** What a user may see about their own slip (no storage paths or QR hashes). */
export function publicSlip(s: SlipDoc) {
  return {
    id: s.id,
    packId: s.packId,
    packThb: s.packThb,
    packCredits: s.packCredits,
    status: s.status,
    qrReadable: s.qrReadable,
    createdAt: s.createdAt,
    decidedAt: s.decidedAt ?? null,
    creditsGranted: s.creditsGranted ?? null,
    rejectReason: s.rejectReason ?? null,
  };
}

export function sendSlipError(res: express.Response, err: unknown): boolean {
  if (err instanceof SlipError) {
    res.status(err.status).json({ code: err.code, error: err.message });
    return true;
  }
  return false;
}

export function createCreditRouter(deps: { credits: CreditStore; config: ConfigStore; slips: SlipService }) {
  const router = express.Router({ caseSensitive: true });
  const me = (res: express.Response) => res.locals.authUser as AuthUser;
  // Every upload is decoded and QR-scanned (CPU heavy), and duplicates / unreadable images never
  // reach the 3-pending cap — so uploads get their own per-user limit.
  const uploadLimiter = createSlidingWindowLimiter({ windowMs: 10 * 60_000, maxRequests: 5 });

  router.get('/', asyncRoute(async (_req, res) => {
    const u = me(res);
    const [balance, ledger, packs, pricing, paymentInfo] = await Promise.all([
      deps.credits.getBalance(u.uid),
      deps.credits.listLedger(u.uid, 50),
      deps.config.getPacks(),
      deps.config.getPricing(),
      deps.config.getPaymentInfo(),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ balance, ledger, packs, pricing, paymentInfo, free: isFreeRole(u) });
  }));

  router.get('/slips', asyncRoute(async (_req, res) => {
    const slips = await deps.slips.listSlips({ uid: me(res).uid, limit: 50 });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ slips: slips.map(publicSlip) });
  }));

  router.post('/slips', asyncRoute(async (req, res) => {
    const u = me(res);
    const limit = uploadLimiter.check(u.uid);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({ code: 'RATE_LIMITED', error: `ส่งสลิปบ่อยเกินไป ลองใหม่ใน ${limit.retryAfterSec} วินาที` });
      return;
    }
    const { packId, imageBase64, mimeType } = req.body ?? {};
    if (typeof packId !== 'string' || typeof imageBase64 !== 'string' || typeof mimeType !== 'string') {
      res.status(400).json({ code: 'BAD_INPUT', error: 'packId, imageBase64 and mimeType are required.' });
      return;
    }
    const image = Buffer.from(imageBase64, 'base64');
    if (image.length === 0 || image.length > MAX_SLIP_BYTES) {
      res.status(400).json({ code: 'BAD_IMAGE', error: 'Slip image must be at most 8 MB.' });
      return;
    }
    try {
      const slip = await deps.slips.submitSlip({ uid: u.uid, email: u.email, packId, image, mime: mimeType });
      res.status(201).json({ slip: publicSlip(slip) });
    } catch (err) {
      if (sendSlipError(res, err)) return;
      throw err;
    }
  }));

  return router;
}
