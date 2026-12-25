/**
 * /api/admin — owner-only management (spec §5.8): slip queue, prices, packs, payment info,
 * credit adjustments and revenue vs Gemini cost. The /api gate already restricts this to the owner.
 */
import express from 'express';
import { KeyInputError, type ApiKeyStore } from './apiKeyStore.ts';
import { isLoginEmail, loginEmailForUsername, normalizeUsername } from '../shared/loginAccount.ts';
import type { StudioRole } from './authGuard.ts';
import { ConfigValidationError, type ConfigStore } from './configStore.ts';
import { CreditInputError, InsufficientCreditsError, type CreditStore, type DayStats } from './creditStore.ts';
import { publicSlip, sendSlipError } from './creditRoutes.ts';
import { asyncRoute } from './processGuards.ts';
import type { RetentionCleanupResult } from './consentRetention.ts';
import type { SlipService, SlipStatus } from './slipStore.ts';

export interface AdminDeps {
  credits: CreditStore;
  config: ConfigStore;
  slips: SlipService;
  apiKeys?: ApiKeyStore;
  readSlipImage(path: string): Promise<Buffer | null>;
  findUserByEmail(email: string): Promise<{ uid: string; email: string } | null>;
  roleOfEmail(email: string, uid: string): StudioRole | null | Promise<StudioRole | null>;
  runRetentionCleanup?: () => Promise<RetentionCleanupResult>;
}

export function summarize(days: DayStats[]) {
  const t = days.reduce(
    (a, d) => ({
      topupThb: a.topupThb + (d.topupThb || 0),
      topupCredits: a.topupCredits + (d.topupCredits || 0),
      chargedCredits: a.chargedCredits + (d.chargedCredits || 0),
      costThb: a.costThb + (d.costThb || 0),
      paidCostThb: a.paidCostThb + (d.paidCostThb || 0),
      paidCredits: a.paidCredits + (d.paidCredits || 0),
      botCostThb: a.botCostThb + (d.botCostThb || 0),
      botCalls: a.botCalls + (d.botCalls || 0),
      calls: a.calls + (d.calls || 0),
    }),
    { topupThb: 0, topupCredits: 0, chargedCredits: 0, costThb: 0, paidCostThb: 0, paidCredits: 0, botCostThb: 0, botCalls: 0, calls: 0 },
  );
  return { ...t, effectiveMultiplier: t.paidCostThb > 0 ? t.paidCredits / 100 / t.paidCostThb : null };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_SUMMARY_DAYS = 92;

function dayCount(from: string, to: string): number | null {
  if (!DAY.test(from) || !DAY.test(to)) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return (b - a) / 86_400_000 + 1;
}

function sendAdminError(res: express.Response, err: unknown): boolean {
  if (sendSlipError(res, err)) return true;
  if (err instanceof ConfigValidationError || err instanceof CreditInputError || err instanceof KeyInputError) {
    res.status(400).json({ code: 'BAD_INPUT', error: err.message });
    return true;
  }
  if (err instanceof InsufficientCreditsError) {
    res.status(400).json({ code: 'BALANCE_WOULD_BE_NEGATIVE', error: err.message });
    return true;
  }
  return false;
}

export function createAdminRouter(deps: AdminDeps) {
  const router = express.Router({ caseSensitive: true });
  const adminUid = (res: express.Response) => (res.locals.authUser as { uid: string }).uid;
  const route = (fn: (req: express.Request, res: express.Response) => Promise<void>) =>
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await fn(req, res);
      } catch (err) {
        if (!sendAdminError(res, err)) throw err;
      }
    });

  // ---- slips
  router.get('/slips', route(async (req, res) => {
    const status = (['pending', 'approved', 'rejected'] as const).find((s) => s === req.query.status) ?? 'pending';
    const slips = await deps.slips.listSlips({ status: status as SlipStatus, limit: 200 });
    res.json({ slips: slips.map((s) => ({ ...publicSlip(s), uid: s.uid, email: s.email, transferredThb: s.transferredThb ?? null })) });
  }));
  router.get('/slips/:id/image', route(async (req, res) => {
    const slip = await deps.slips.getSlip(req.params.id);
    const image = slip ? await deps.readSlipImage(slip.imagePath) : null;
    if (!slip || !image) {
      res.status(404).json({ error: 'Slip image not found.' });
      return;
    }
    res.type(slip.mime).send(image);
  }));
  router.post('/slips/:id/approve', route(async (req, res) => {
    const { transferredThb, credits } = req.body ?? {};
    const slip = await deps.slips.approveSlip({
      slipId: req.params.id,
      adminUid: adminUid(res),
      transferredThb: Number(transferredThb),
      credits: Number(credits),
    });
    res.json({ slip: publicSlip(slip) });
  }));
  router.post('/slips/:id/reject', route(async (req, res) => {
    const slip = await deps.slips.rejectSlip({ slipId: req.params.id, adminUid: adminUid(res), reason: req.body?.reason });
    res.json({ slip: publicSlip(slip) });
  }));

  // ---- configuration
  router.get('/pricing', route(async (_req, res) => {
    res.json({ pricing: await deps.config.getPricing() });
  }));
  router.put('/pricing', route(async (req, res) => {
    res.json({ pricing: await deps.config.savePricing(req.body, adminUid(res)) });
  }));
  router.get('/packs', route(async (_req, res) => {
    res.json({ packs: await deps.config.getPacks() });
  }));
  router.put('/packs', route(async (req, res) => {
    res.json({ packs: await deps.config.savePacks(req.body?.packs, adminUid(res)) });
  }));
  router.get('/payment-info', route(async (_req, res) => {
    res.json({ paymentInfo: await deps.config.getPaymentInfo() });
  }));
  router.put('/payment-info', route(async (req, res) => {
    res.json({ paymentInfo: await deps.config.savePaymentInfo(req.body, adminUid(res)) });
  }));

  // ---- users and credits
  router.get('/users', route(async (req, res) => {
    const query = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
    // The owner may type a username (password accounts) instead of an email
    const username = normalizeUsername(query);
    const email = username ? loginEmailForUsername(username) : query;
    if (!email || email.length > 254) {
      res.status(400).json({ code: 'BAD_INPUT', error: 'email is required.' });
      return;
    }
    const user = await deps.findUserByEmail(email);
    if (!user) {
      res.status(404).json({ error: 'No user with this email.' });
      return;
    }
    res.json({ uid: user.uid, email: user.email, role: await deps.roleOfEmail(user.email, user.uid), balance: await deps.credits.getBalance(user.uid) });
  }));
  router.get('/users/:uid/ledger', route(async (req, res) => {
    if (!UID.test(req.params.uid)) {
      res.status(400).json({ code: 'BAD_INPUT', error: 'Bad uid.' });
      return;
    }
    const [balance, ledger] = await Promise.all([
      deps.credits.getBalance(req.params.uid),
      deps.credits.listLedger(req.params.uid, 100),
    ]);
    res.json({ balance, ledger });
  }));
  router.post('/users/:uid/adjust', route(async (req, res) => {
    if (!UID.test(req.params.uid)) {
      res.status(400).json({ code: 'BAD_INPUT', error: 'Bad uid.' });
      return;
    }
    const { amount, reason } = req.body ?? {};
    if (typeof amount !== 'number' || typeof reason !== 'string') {
      res.status(400).json({ code: 'BAD_INPUT', error: 'amount (number) and reason (text) are required.' });
      return;
    }
    const r = await deps.credits.adjust(req.params.uid, amount, reason, adminUid(res));
    res.json({ balance: r.balanceAfter, entryId: r.entryId });
  }));

  // ---- revenue vs cost
  router.get('/summary', route(async (req, res) => {
    const from = String(req.query.from ?? '');
    const to = String(req.query.to ?? '');
    const n = dayCount(from, to);
    if (n === null || n > MAX_SUMMARY_DAYS) {
      res.status(400).json({ code: 'BAD_INPUT', error: `Give from/to as YYYY-MM-DD, at most ${MAX_SUMMARY_DAYS} days.` });
      return;
    }
    const days = await deps.credits.getStats(from, to);
    res.json({ days, totals: summarize(days) });
  }));

  // ---- service keys (LINE AutoCut, spec §5.12)
  router.get('/service-keys', route(async (_req, res) => {
    if (!deps.apiKeys) {
      res.status(503).json({ error: 'API key store is not configured.' });
      return;
    }
    res.json({ keys: await deps.apiKeys.listServiceKeys() });
  }));
  router.post('/service-keys', route(async (req, res) => {
    if (!deps.apiKeys) {
      res.status(503).json({ error: 'API key store is not configured.' });
      return;
    }
    const authUser = res.locals.authUser as { uid: string; email?: string };
    // Service keys act as the owner and outlive the account that made them
    if (isLoginEmail(authUser.email)) {
      res.status(403).json({ code: 'GOOGLE_OWNER_ONLY', error: 'สร้าง Service Key ได้เฉพาะเจ้าของที่เข้าสู่ระบบด้วย Google' });
      return;
    }
    const { name, dailyCostCapThb, naturalVoiceTags } = req.body ?? {};
    const created = await deps.apiKeys.createServiceKey({
      ownerUid: authUser.uid,
      ownerEmail: authUser.email || '',
      name,
      dailyCostCapThb,
      naturalVoiceTags,
    });
    res.status(201).json(created);
  }));
  router.patch('/service-keys/:id', route(async (req, res) => {
    if (!deps.apiKeys) {
      res.status(503).json({ error: 'API key store is not configured.' });
      return;
    }
    const key = await deps.apiKeys.updateServiceKey(req.params.id, {
      dailyCostCapThb: req.body?.dailyCostCapThb,
      naturalVoiceTags: req.body?.naturalVoiceTags,
    });
    res.json({ key });
  }));
  router.delete('/service-keys/:id', route(async (req, res) => {
    if (!deps.apiKeys) {
      res.status(503).json({ error: 'API key store is not configured.' });
      return;
    }
    const revoked = await deps.apiKeys.revokeKey(req.params.id, {
      uid: adminUid(res),
      isOwner: true,
      expectedKind: 'service',
    });
    if (!revoked) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'Service key not found.' });
      return;
    }
    res.json({ revoked: true, id: req.params.id });
  }));

  // ---- retention cleanup (BL-041): purges expired 1-year voice consent & deleted legal records
  router.post('/retention/cleanup', route(async (_req, res) => {
    if (!deps.runRetentionCleanup) {
      res.status(501).json({ error: 'Retention cleanup is not configured.' });
      return;
    }
    const result = await deps.runRetentionCleanup();
    res.json(result);
  }));

  return router;
}
