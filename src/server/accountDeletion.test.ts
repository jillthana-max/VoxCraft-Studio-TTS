import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteUserAccount } from './accountDeletion.ts';
import { createMemoryCreditStore } from './creditStore.ts';
import { createMemoryLegalStore } from './legalStore.ts';
import { createFirestoreSlipRepo, createMemorySlipRepo, createSlipService } from './slipStore.ts';
import { CONSENT_RETENTION_MS } from './consentRetention.ts';
import { LEGAL_PRIVACY_VERSION, LEGAL_TERMS_VERSION } from '../shared/legal/versions.ts';
import type { VoiceRecord } from './voiceOwnership.ts';

test('deleteUserAccount removes only caller data, preserves 1-year voice consent, and deletes auth user last', async () => {
  const t0 = Date.parse('2026-12-15T10:00:00Z');
  const order: string[] = [];

  const credits = createMemoryCreditStore();
  await credits.adjust('u1', 500, 'seed u1', 'admin');
  await credits.adjust('u2', 800, 'seed u2', 'admin');

  const legal = createMemoryLegalStore();
  await legal.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, t0 - 10_000);
  await legal.acceptApp('u2', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, t0 - 10_000);

  const slipRepo = createMemorySlipRepo();
  const slips = createSlipService({
    repo: slipRepo,
    credits,
    getPacks: async () => [{ id: 'p100', thb: 100, credits: 10_000, bonusPct: 0 }],
  });
  // Seed slips for u1 (1 approved, 1 pending) and u2 (1 pending)
  await slipRepo.saveImage('slips/u1/s1.png', Buffer.from('img1'), 'image/png');
  await slipRepo.create({
    id: 's1',
    uid: 'u1',
    email: 'u1@example.com',
    packId: 'p100',
    packThb: 100,
    packCredits: 10_000,
    status: 'approved',
    qrReadable: true,
    qrKey: 'ref_hash_1',
    imagePath: 'slips/u1/s1.png',
    mime: 'image/png',
    createdAt: new Date(t0 - 5000),
  });
  await slipRepo.saveImage('slips/u1/s2.png', Buffer.from('img2'), 'image/png');
  await slipRepo.create({
    id: 's2',
    uid: 'u1',
    email: 'u1@example.com',
    packId: 'p100',
    packThb: 100,
    packCredits: 10_000,
    status: 'pending',
    qrReadable: false,
    qrKey: null,
    imagePath: 'slips/u1/s2.png',
    mime: 'image/png',
    createdAt: new Date(t0 - 4000),
  });
  await slipRepo.saveImage('slips/u2/s3.png', Buffer.from('img3'), 'image/png');
  await slipRepo.create({
    id: 's3',
    uid: 'u2',
    email: 'u2@example.com',
    packId: 'p100',
    packThb: 100,
    packCredits: 10_000,
    status: 'pending',
    qrReadable: false,
    qrKey: null,
    imagePath: 'slips/u2/s3.png',
    mime: 'image/png',
    createdAt: new Date(t0 - 3000),
  });

  const voices = new Map<string, VoiceRecord>([
    [
      'voice_u1',
      {
        voiceRef: 'voice_u1',
        ownerUid: 'u1',
        kind: 'replicated',
        displayName: 'U1 Voice',
        createdAtMs: t0 - 9000,
        consentStoragePath: 'consent/u1/voice_u1.audio',
      },
    ],
    [
      'voice_u2',
      {
        voiceRef: 'voice_u2',
        ownerUid: 'u2',
        kind: 'replicated',
        displayName: 'U2 Voice',
        createdAtMs: t0 - 9000,
        consentStoragePath: 'consent/u2/voice_u2.audio',
      },
    ],
  ]);

  const geminiDeleted: string[] = [];
  const deletedVoiceCounters: string[] = [];
  const deletedAuthUids: string[] = [];

  const result = await deleteUserAccount(
    'u1',
    {
      deleteUserHistoryAndProfile: async (uid) => {
        order.push(`profile:${uid}`);
        return { deletedDocs: 4, deletedAudioFiles: 2 };
      },
      // Even if a buggy caller returned u2's voice, deleteUserAccount must skip it
      listVoicesOwnedBy: async () => [...voices.values()],
      deleteGeminiVoice: async (ref) => {
        order.push(`gemini:${ref}`);
        geminiDeleted.push(ref);
      },
      deleteVoicePreviews: async (uid) => {
        order.push(`previews:${uid}`);
      },
      markVoiceDeleted: async (ref, nowMs) => {
        const v = voices.get(ref)!;
        voices.set(ref, { ...v, deletedAtMs: nowMs, purgeAfterMs: nowMs + CONSENT_RETENTION_MS });
      },
      deleteVoiceCounter: async (uid) => {
        order.push(`voiceCounter:${uid}`);
        deletedVoiceCounters.push(uid);
      },
      purgeUserSlips: (uid) => {
        order.push(`slips:${uid}`);
        return slips.purgeUserSlips(uid);
      },
      deleteUserApiKeys: async (uid) => {
        order.push(`keys:${uid}`);
        return 1;
      },
      closeWallet: (uid) => {
        order.push(`wallet:${uid}`);
        return credits.closeWallet(uid);
      },
      markLegalDeleted: (uid, nowMs) => {
        order.push(`legal:${uid}`);
        return legal.markAccountDeleted(uid, nowMs);
      },
      deleteAuthUser: async (uid) => {
        order.push(`auth:${uid}`);
        deletedAuthUids.push(uid);
      },
    },
    t0,
  );

  // Verify u1 deletion summary
  assert.equal(result.deletedProfileDocs, 4);
  assert.equal(result.deletedAudioFiles, 2);
  assert.equal(result.deletedVoices, 1);
  assert.equal(result.retainedConsentVoices, 1);
  assert.equal(result.deletedSlips, 1);
  assert.equal(result.anonymizedSlips, 1);
  assert.equal(result.deletedSlipImages, 2);
  assert.equal(result.deletedApiKeys, 1);
  assert.equal(result.forfeitedCredits, 500);
  assert.equal(result.authUserDeleted, true);

  // Auth user deleted last
  assert.equal(order[order.length - 1], 'auth:u1');
  assert.deepEqual(deletedAuthUids, ['u1']);

  // u1 voice soft-deleted with 1-year consent retention; u2 voice untouched
  assert.deepEqual(geminiDeleted, ['voice_u1']);
  assert.equal(voices.get('voice_u1')?.deletedAtMs, t0);
  assert.equal(voices.get('voice_u1')?.purgeAfterMs, t0 + CONSENT_RETENTION_MS);
  assert.equal(voices.get('voice_u1')?.consentStoragePath, 'consent/u1/voice_u1.audio');
  assert.equal(voices.get('voice_u2')?.deletedAtMs, undefined);

  // u1 wallet zeroed with append-only ledger; u2 wallet untouched
  assert.equal(await credits.getBalance('u1'), 0);
  const u1Ledger = await credits.listLedger('u1');
  assert.equal(u1Ledger[0].type, 'account_deleted');
  assert.equal(u1Ledger[0].amount, -500);
  assert.equal(await credits.getBalance('u2'), 800);

  // u1 slips: s2 deleted, s1 anonymized, images removed, slipCounter deleted; u2 slip untouched
  assert.equal(await slipRepo.get('s2'), null);
  const s1 = await slipRepo.get('s1');
  assert.equal(s1?.email, '[deleted]');
  assert.equal(s1?.imagePath, '');
  assert.equal(slipRepo.images.has('slips/u1/s1.png'), false);
  assert.equal(slipRepo.images.has('slips/u1/s2.png'), false);
  assert.equal(slipRepo.deletedCounters.has('u1'), true);
  assert.equal(slipRepo.deletedCounters.has('u2'), false);
  assert.equal((await slipRepo.get('s3'))?.email, 'u2@example.com');
  assert.equal(slipRepo.images.has('slips/u2/s3.png'), true);

  // u1 voiceCounter deleted; u2 untouched
  assert.deepEqual(deletedVoiceCounters, ['u1']);

  // u1 legal acceptance marked deleted for 1 year; u2 untouched
  assert.equal((await legal.get('u1'))?.deletedAtMs, t0);
  assert.equal((await legal.get('u2'))?.deletedAtMs, undefined);
});

test('purgeUserSlips deletes Firestore slipCounters/{uid} for the deleted user only (BL-044 + BL-069)', async () => {
  const deletedDocs: string[] = [];
  const fakeDb = {
    collection(name: string) {
      return {
        where(_field: string, _op: string, uid: string) {
          return {
            limit() {
              return {
                async get() {
                  if (name === 'slips' && uid === 'u1') {
                    return {
                      docs: [
                        {
                          data: () => ({
                            id: 's_pending',
                            uid: 'u1',
                            email: 'u1@example.com',
                            packId: 'p100',
                            packThb: 100,
                            packCredits: 10_000,
                            status: 'pending',
                            qrReadable: false,
                            qrKey: null,
                            imagePath: 'slips/u1/s_pending.png',
                            mime: 'image/png',
                            createdAt: new Date(),
                          }),
                        },
                      ],
                    };
                  }
                  return { docs: [] };
                },
              };
            },
          };
        },
        doc(id: string) {
          return {
            async delete() {
              deletedDocs.push(`${name}/${id}`);
            },
          };
        },
      };
    },
  };
  const deletedFiles: string[] = [];
  const fakeBucket = {
    file(p: string) {
      return {
        async save() {},
        async delete() {
          deletedFiles.push(p);
        },
      };
    },
  };

  const repo = createFirestoreSlipRepo(fakeDb as never, fakeBucket);
  const service = createSlipService({
    repo,
    credits: createMemoryCreditStore(),
    getPacks: async () => [],
  });

  const r = await service.purgeUserSlips('u1');
  assert.equal(r.deletedSlips, 1);
  assert.equal(r.deletedImages, 1);
  assert.deepEqual(deletedFiles, ['slips/u1/s_pending.png']);
  assert.deepEqual(deletedDocs, ['slips/s_pending', 'slipCounters/u1']);
});

test('SEC-007: purgeUserSlips loops across multiple batches (>200 slips) without skipping or touching other users', async () => {
  const slipRepo = createMemorySlipRepo();
  const credits = createMemoryCreditStore();
  const slips = createSlipService({
    repo: slipRepo,
    credits,
    getPacks: async () => [],
  });

  const t0 = Date.parse('2026-12-15T10:00:00Z');
  // Seed 235 slips for u1 (mix of approved, pending, rejected) + 2 slips for u2
  for (let i = 0; i < 235; i += 1) {
    const id = `s_${String(i).padStart(4, '0')}`;
    const status = i % 3 === 0 ? 'approved' : i % 3 === 1 ? 'pending' : 'rejected';
    const imagePath = `slips/u1/${id}.png`;
    await slipRepo.saveImage(imagePath, Buffer.from(`img_${i}`), 'image/png');
    await slipRepo.create({
      id,
      uid: 'u1',
      email: 'u1@example.com',
      packId: 'p100',
      packThb: 100,
      packCredits: 10_000,
      status,
      qrReadable: false,
      qrKey: null,
      imagePath,
      mime: 'image/png',
      createdAt: new Date(t0 + i),
    });
  }
  await slipRepo.saveImage('slips/u2/other.png', Buffer.from('u2'), 'image/png');
  await slipRepo.create({
    id: 's_other',
    uid: 'u2',
    email: 'u2@example.com',
    packId: 'p100',
    packThb: 100,
    packCredits: 10_000,
    status: 'pending',
    qrReadable: false,
    qrKey: null,
    imagePath: 'slips/u2/other.png',
    mime: 'image/png',
    createdAt: new Date(t0),
  });

  const expectedApproved = Math.ceil(235 / 3); // 0, 3, ..., 234 => 79
  const expectedDeleted = 235 - expectedApproved; // 156

  const res = await slips.purgeUserSlips('u1', 50);
  assert.equal(res.anonymizedSlips, expectedApproved);
  assert.equal(res.deletedSlips, expectedDeleted);
  assert.equal(res.deletedImages, 235);

  const remainingU1 = await slipRepo.listByUid('u1');
  assert.equal(remainingU1.length, expectedApproved);
  assert.ok(remainingU1.every((s) => s.status === 'approved' && s.email === '[deleted]' && s.imagePath === ''));

  // u2 untouched
  const remainingU2 = await slipRepo.listByUid('u2');
  assert.equal(remainingU2.length, 1);
  assert.ok(slipRepo.images.has('slips/u2/other.png'));
});

test('SEC-007: deleteUserAccount invokes deleteUserBotArchive and reports counts', async () => {
  let calledUid = '';
  const result = await deleteUserAccount('u_bot', {
    deleteUserHistoryAndProfile: async () => ({ deletedDocs: 1, deletedAudioFiles: 0 }),
    deleteUserBotArchive: async (uid) => {
      calledUid = uid;
      return { deletedRecords: 3, deletedAudioFiles: 3, deletedDirectCache: 2 };
    },
    listVoicesOwnedBy: async () => [],
    deleteGeminiVoice: async () => {},
    deleteVoicePreviews: async () => {},
    markVoiceDeleted: async () => {},
    purgeUserSlips: async () => ({ deletedSlips: 0, anonymizedSlips: 0, deletedImages: 0 }),
    closeWallet: async () => ({ forfeitedCredits: 0 }),
    markLegalDeleted: async () => {},
    deleteAuthUser: async () => {},
  });

  assert.equal(calledUid, 'u_bot');
  assert.equal(result.deletedBotRecords, 3);
  assert.equal(result.deletedBotAudioFiles, 3);
  assert.equal(result.deletedBotDirectCache, 2);
});

test('deleteUserAccount rejects invalid uid', async () => {
  await assert.rejects(
    () =>
      deleteUserAccount('../evil', {
        deleteUserHistoryAndProfile: async () => ({ deletedDocs: 0, deletedAudioFiles: 0 }),
        listVoicesOwnedBy: async () => [],
        deleteGeminiVoice: async () => {},
        deleteVoicePreviews: async () => {},
        markVoiceDeleted: async () => {},
        purgeUserSlips: async () => ({ deletedSlips: 0, anonymizedSlips: 0, deletedImages: 0 }),
        closeWallet: async () => ({ forfeitedCredits: 0 }),
        markLegalDeleted: async () => {},
        deleteAuthUser: async () => {},
      }),
    /Invalid uid/,
  );
});
