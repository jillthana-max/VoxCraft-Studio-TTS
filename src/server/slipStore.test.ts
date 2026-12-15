import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { DEFAULT_PACKS } from '../shared/pricing.ts';
import { createMemoryCreditStore } from './creditStore.ts';
import { SlipError, createMemorySlipRepo, createSlipService } from './slipStore.ts';

const qrPng = fs.readFileSync(new URL('./__fixtures__/qr-sample.png', import.meta.url));
const blankPng = (() => {
  const p = new PNG({ width: 32, height: 32 });
  p.data.fill(255);
  return PNG.sync.write(p);
})();

function setup() {
  const credits = createMemoryCreditStore();
  const repo = createMemorySlipRepo();
  const slips = createSlipService({ repo, credits, getPacks: async () => DEFAULT_PACKS });
  return { credits, repo, slips };
}

const submit = (slips: ReturnType<typeof setup>["slips"], uid: string, image: Buffer = qrPng) =>
  slips.submitSlip({ uid, email: `${uid}@example.com`, packId: 'p100', image, mime: 'image/png' });

async function code(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return err instanceof SlipError ? err.code : String(err);
  }
  return undefined;
}

test('submit creates a pending slip with pack values and a readable QR', async () => {
  const { slips, repo } = setup();
  const s = await submit(slips, 'u1');
  assert.equal(s.status, 'pending');
  assert.equal(s.packThb, 100);
  assert.equal(s.packCredits, 10000);
  assert.equal(s.qrReadable, true);
  assert.match(s.qrKey ?? '', /^[0-9a-f]{64}$/);
  assert.ok(repo.images.has(`slips/u1/${s.id}.png`));
});

test('duplicate QR is rejected even from another user', async () => {
  const { slips } = setup();
  await submit(slips, 'u1');
  assert.equal(await code(submit(slips, 'u2')), 'SLIP_DUPLICATE');
  assert.equal((await slips.listSlips({ status: 'pending' })).length, 1);
});

test('unreadable QR is accepted and flagged', async () => {
  const { slips } = setup();
  const s = await submit(slips, 'u1', blankPng);
  assert.equal(s.qrReadable, false);
  assert.equal(s.qrKey, null);
});

test('fourth pending slip is rejected', async () => {
  const { slips } = setup();
  for (let i = 0; i < 3; i++) await submit(slips, 'u1', blankPng);
  assert.equal(await code(submit(slips, 'u1', blankPng)), 'TOO_MANY_PENDING');
});

test('unknown pack is rejected', async () => {
  const { slips } = setup();
  assert.equal(
    await code(slips.submitSlip({ uid: 'u1', email: 'u1@example.com', packId: 'nope', image: qrPng, mime: 'image/png' })),
    'UNKNOWN_PACK',
  );
});

test('approve adds credits once; second approve is SLIP_NOT_PENDING', async () => {
  const { slips, credits } = setup();
  const s = await submit(slips, 'u1');
  const results = await Promise.allSettled([
    slips.approveSlip({ slipId: s.id, adminUid: 'admin', transferredThb: 100, credits: 10000 }),
    slips.approveSlip({ slipId: s.id, adminUid: 'admin', transferredThb: 100, credits: 10000 }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal((rejected.reason as SlipError).code, 'SLIP_NOT_PENDING');
  assert.equal(await credits.getBalance('u1'), 10000);
});

test('approve after reject is SLIP_NOT_PENDING', async () => {
  const { slips, credits } = setup();
  const s = await submit(slips, 'u1');
  await slips.rejectSlip({ slipId: s.id, adminUid: 'admin', reason: 'wrong amount' });
  assert.equal(await code(slips.approveSlip({ slipId: s.id, adminUid: 'admin', transferredThb: 100, credits: 10000 })), 'SLIP_NOT_PENDING');
  assert.equal(await credits.getBalance('u1'), 0);
});

test('rejected slip QR stays blocked', async () => {
  const { slips } = setup();
  const s = await submit(slips, 'u1');
  await slips.rejectSlip({ slipId: s.id, adminUid: 'admin', reason: 'fake slip' });
  assert.equal(await code(submit(slips, 'u1')), 'SLIP_DUPLICATE');
});

test('reject needs a reason', async () => {
  const { slips } = setup();
  const s = await submit(slips, 'u1');
  assert.equal(await code(slips.rejectSlip({ slipId: s.id, adminUid: 'admin', reason: 'x' })), 'BAD_INPUT');
});

test('approve records transferredThb, packId and creditsGranted in the topup ledger entry', async () => {
  const { slips, credits } = setup();
  const s = await submit(slips, 'u1');
  const approved = await slips.approveSlip({ slipId: s.id, adminUid: 'admin', transferredThb: 90, credits: 9000 });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.creditsGranted, 9000);
  assert.equal(approved.transferredThb, 90);
  const [entry] = await credits.listLedger('u1');
  assert.equal(entry.type, 'topup');
  assert.equal(entry.slipId, s.id);
  assert.equal(entry.packId, 'p100');
  assert.equal(entry.transferredThb, 90);
  assert.equal(entry.amount, 9000);
});

test('approve validates admin inputs', async () => {
  const { slips } = setup();
  const s = await submit(slips, 'u1');
  assert.equal(await code(slips.approveSlip({ slipId: s.id, adminUid: 'a', transferredThb: 0, credits: 100 })), 'BAD_INPUT');
  assert.equal(await code(slips.approveSlip({ slipId: s.id, adminUid: 'a', transferredThb: 100, credits: 1.5 })), 'BAD_INPUT');
  assert.equal(await code(slips.approveSlip({ slipId: 'missing', adminUid: 'a', transferredThb: 100, credits: 100 })), 'SLIP_NOT_FOUND');
});

test('concurrent submitSlip calls never exceed the max 3 pending cap (BL-069)', async () => {
  const { slips, repo } = setup();
  // Add a tiny async delay on saveImage to widen the race window between check and create
  const origSave = repo.saveImage.bind(repo);
  repo.saveImage = async (p, img, mime) => {
    await new Promise((r) => setTimeout(r, 10));
    return origSave(p, img, mime);
  };

  const results = await Promise.allSettled(
    Array.from({ length: 6 }, () => submit(slips, 'u_race', blankPng)),
  );
  const ok = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

  assert.equal(ok.length, 3);
  assert.equal(rejected.length, 3);
  assert.ok(rejected.every((r) => r.reason instanceof SlipError && r.reason.code === 'TOO_MANY_PENDING'));
  assert.equal((await slips.listSlips({ uid: 'u_race', status: 'pending' })).length, 3);

  // After rejecting one pending slip, another submission is allowed again
  const firstId = (ok[0] as PromiseFulfilledResult<{ id: string }>).value.id;
  await slips.rejectSlip({ slipId: firstId, adminUid: 'admin', reason: 'blurry image' });
  const fourth = await submit(slips, 'u_race', qrPng);
  assert.equal(fourth.status, 'pending');
  assert.equal((await slips.listSlips({ uid: 'u_race', status: 'pending' })).length, 3);
});

test('SEC-014: submitSlip deletes uploaded image and releases ref when repo.create fails', async () => {
  const baseRepo = createMemorySlipRepo();
  const savedPaths: string[] = [];
  const deletedPaths: string[] = [];
  let releasedRef: string | null = null;

  const failingRepo = {
    ...baseRepo,
    async saveImage(imagePath: string, image: Buffer, mime: string) {
      savedPaths.push(imagePath);
      return baseRepo.saveImage(imagePath, image, mime);
    },
    async create() {
      throw new SlipError('TOO_MANY_PENDING', 'Simulated concurrent cap race');
    },
    async deleteImage(imagePath: string) {
      deletedPaths.push(imagePath);
      return baseRepo.deleteImage(imagePath);
    },
    async releaseRef(qrKey: string) {
      releasedRef = qrKey;
      return baseRepo.releaseRef(qrKey);
    },
  };

  const slips = createSlipService({
    repo: failingRepo,
    credits: createMemoryCreditStore(),
    getPacks: async () => DEFAULT_PACKS,
  });

  await assert.rejects(
    () => submit(slips, 'u_orphan', qrPng),
    (e: unknown) => e instanceof SlipError && e.code === 'TOO_MANY_PENDING',
  );

  assert.equal(savedPaths.length, 1);
  assert.deepEqual(deletedPaths, savedPaths, 'uploaded slip image must be deleted when create fails');
  assert.ok(releasedRef, 'claimed QR ref must be released when create fails');
});
