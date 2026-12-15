import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SERVICE_DAILY_CAP_THB,
  KeyDailyLimitError,
  KeyInputError,
  MAX_ACTIVE_PERSONAL_KEYS,
  ServiceKeyCapError,
  createFirestoreApiKeyStore,
  createMemoryApiKeyStore,
  hashApiKey,
  isManagedApiKeyFormat,
  parseOnBehalfOf,
  publicApiKey,
} from './apiKeyStore.ts';

test('parseOnBehalfOf accepts valid line:<userId> and rejects missing or unsafe values', () => {
  const parsed = parseOnBehalfOf('line:U1234_abc-99');
  assert.deepEqual(parsed, {
    raw: 'line:U1234_abc-99',
    provider: 'line',
    endUserId: 'U1234_abc-99',
    ownerUid: 'obo_line_U1234_abc-99',
  });

  for (const bad of [undefined, null, '', '   ', 'U1234', 'line:', 'other:123', 'line:../etc', 'line:a/b', 'line:a b']) {
    assert.equal(parseOnBehalfOf(bad as string | undefined), null, `should reject ${JSON.stringify(bad)}`);
  }
});

test('personal key: created with vxk_ prefix, stored only as hash, verified, and revoked', async () => {
  const store = createMemoryApiKeyStore();
  const created = await store.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'OpenBot Mac',
    dailyCreditLimit: 5000,
  });

  assert.ok(created.secret.startsWith('vxk_'));
  assert.equal(isManagedApiKeyFormat(created.secret), true);
  assert.equal(created.key.name, 'OpenBot Mac');
  assert.equal(created.key.prefix, created.secret.slice(0, 12));
  assert.equal(created.key.dailyCreditLimit, 5000);
  assert.equal('keyHash' in created.key, false);
  assert.equal('secret' in created.key, false);

  // Verify with valid key
  const verified = await store.verifyKey(created.secret);
  assert.ok(verified);
  assert.equal(verified.id, created.key.id);
  assert.equal(verified.ownerUid, 'uid-alice');
  assert.equal(verified.keyHash, hashApiKey(created.secret));
  assert.ok(verified.lastUsedAtMs && verified.lastUsedAtMs > 0);

  // Wrong key returns null
  assert.equal(await store.verifyKey('vxk_wrong_key_00000000000000000000'), null);

  // Another user cannot revoke Alice's key
  const bobRevoke = await store.revokeKey(created.key.id, { uid: 'uid-bob', isOwner: false, expectedKind: 'personal' });
  assert.equal(bobRevoke, false);
  assert.ok(await store.verifyKey(created.secret));

  // Alice revokes her own key
  const aliceRevoke = await store.revokeKey(created.key.id, { uid: 'uid-alice', isOwner: false, expectedKind: 'personal' });
  assert.equal(aliceRevoke, true);

  // Revoked key fails verification
  assert.equal(await store.verifyKey(created.secret), null);

  // Listing shows revoked status and no hash
  const list = await store.listPersonalKeys('uid-alice');
  assert.equal(list.length, 1);
  assert.ok(list[0].revokedAtMs);
  assert.equal('keyHash' in list[0], false);
});

test('personal key dailyCreditLimit is enforced, refundable on failure, and resets next Thai day', async () => {
  const store = createMemoryApiKeyStore();
  const { key } = await store.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Capped Key',
    dailyCreditLimit: 100,
  });

  const day1 = Date.UTC(2026, 11, 15, 5, 0, 0); // 12:00 BKK on 2026-12-15
  const day2 = Date.UTC(2026, 11, 16, 5, 0, 0); // 12:00 BKK on 2026-12-16

  const r1 = await store.reserveDailyCredits(key.id, 60, day1);
  assert.equal(r1.dayCreditsUsed, 60);

  // 60 + 50 > 100 → rejected
  await assert.rejects(() => store.reserveDailyCredits(key.id, 50, day1), KeyDailyLimitError);

  // Release 60 (failed Gemini call) → can now reserve 50
  await store.releaseDailyCredits(key.id, 60, r1.dayKey);
  const r2 = await store.reserveDailyCredits(key.id, 80, day1);
  assert.equal(r2.dayCreditsUsed, 80);

  // Next Thai day resets usage
  const r3 = await store.reserveDailyCredits(key.id, 90, day2);
  assert.equal(r3.dayCreditsUsed, 90);
});

test('service key: default 500 THB cap, editable, 80% alert once per day, blocks at 100%, tracks monthly cost', async () => {
  const store = createMemoryApiKeyStore();
  const { key, secret } = await store.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE AutoCut Prod',
  });

  assert.ok(secret.startsWith('vxs_'));
  assert.equal(key.kind, 'service');
  assert.equal(key.dailyCostCapThb, DEFAULT_SERVICE_DAILY_CAP_THB);

  // Update cap to 100 THB
  const updated = await store.updateServiceKeyCap(key.id, 100);
  assert.equal(updated.dailyCostCapThb, 100);

  await assert.rejects(() => store.updateServiceKeyCap(key.id, 0), KeyInputError);

  const day1 = Date.UTC(2026, 11, 15, 5, 0, 0);
  const day2 = Date.UTC(2026, 11, 16, 5, 0, 0);

  await store.checkServiceKeyCap(key.id, day1);

  // 50 THB → 50%, no alert
  const c1 = await store.recordServiceKeyCost(key.id, 50, day1);
  assert.equal(c1.crossed80, false);

  // +35 THB → 85%, crosses 80% alert for the first time today
  const c2 = await store.recordServiceKeyCost(key.id, 35, day1);
  assert.equal(c2.crossed80, true);
  assert.equal(c2.dayCostThb, 85);

  // +5 THB → 90%, already alerted today so crossed80 is false
  const c3 = await store.recordServiceKeyCost(key.id, 5, day1);
  assert.equal(c3.crossed80, false);

  // +15 THB → 105 THB >= 100 cap
  await store.recordServiceKeyCost(key.id, 15, day1);
  await assert.rejects(() => store.checkServiceKeyCap(key.id, day1), ServiceKeyCapError);

  // Check admin listing shows alert80 and daily/monthly cost
  const listDay1 = await store.listServiceKeys(day1);
  assert.equal(listDay1.length, 1);
  assert.equal(listDay1[0].dayCostThb, 105);
  assert.equal(listDay1[0].monthCostThb, 105);
  assert.equal(listDay1[0].alert80, true);

  // Next day: daily cost resets, monthly cost accumulates
  await store.checkServiceKeyCap(key.id, day2);
  await store.recordServiceKeyCost(key.id, 20, day2);
  const listDay2 = await store.listServiceKeys(day2);
  assert.equal(listDay2[0].dayCostThb, 20);
  assert.equal(listDay2[0].monthCostThb, 125);
  assert.equal(listDay2[0].alert80, false);
});

test('publicApiKey never exposes keyHash', () => {
  const dto = publicApiKey(
    {
      id: 'key_1',
      kind: 'personal',
      name: 'My Key',
      prefix: 'vxk_12345678',
      keyHash: 'secret-sha256-hash',
      ownerUid: 'u1',
      ownerEmail: 'u1@example.com',
      createdAtMs: 1000,
      lastUsedAtMs: null,
      revokedAtMs: null,
      dailyCreditLimit: null,
      dayKey: '2026-12-15',
      dayCreditsUsed: 0,
      dailyCostCapThb: 0,
      dayCostThb: 0,
      dayCalls: 0,
      monthKey: '2026-12',
      monthCostThb: 0,
      monthCalls: 0,
      alert80DayKey: null,
    },
    Date.UTC(2026, 11, 15, 5, 0, 0),
  );
  assert.equal('keyHash' in dto, false);
  assert.deepEqual(dto.naturalVoiceTags, ['breath', 'sigh', 'laugh', 'gasp']);
});

test('personal and service keys store, validate, default, and update naturalVoiceTags', async () => {
  const store = createMemoryApiKeyStore();

  // Default personal key -> all four tags
  const defaultKey = await store.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Default Tags Key',
  });
  assert.deepEqual(defaultKey.key.naturalVoiceTags, ['breath', 'sigh', 'laugh', 'gasp']);
  const verifiedDefault = await store.verifyKey(defaultKey.secret);
  assert.deepEqual(verifiedDefault?.naturalVoiceTags, ['breath', 'sigh', 'laugh', 'gasp']);

  // Restricted personal key -> stores subset in canonical order
  const restricted = await store.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'No Laugh Key',
    naturalVoiceTags: ['sigh', 'breath', 'breath'],
  });
  assert.deepEqual(restricted.key.naturalVoiceTags, ['breath', 'sigh']);
  const verifiedRestricted = await store.verifyKey(restricted.secret);
  assert.deepEqual(verifiedRestricted?.naturalVoiceTags, ['breath', 'sigh']);

  // Empty array (pauses only) is valid
  const emptyTags = await store.createPersonalKey({
    ownerUid: 'uid-alice',
    ownerEmail: 'alice@example.com',
    name: 'Pauses Only',
    naturalVoiceTags: [],
  });
  assert.deepEqual(emptyTags.key.naturalVoiceTags, []);

  // Invalid tag rejected on create
  await assert.rejects(
    () =>
      store.createPersonalKey({
        ownerUid: 'uid-alice',
        ownerEmail: 'alice@example.com',
        name: 'Bad Tags',
        naturalVoiceTags: ['breath', 'scream'] as unknown as ('breath' | 'sigh' | 'laugh' | 'gasp')[],
      }),
    KeyInputError,
  );

  // Update personal key tags: owner succeeds, other user returns null, invalid tag rejects
  const bobUpdate = await store.updatePersonalKeyTags(
    restricted.key.id,
    { uid: 'uid-bob', isOwner: false },
    ['breath'],
  );
  assert.equal(bobUpdate, null);

  const updated = await store.updatePersonalKeyTags(
    restricted.key.id,
    { uid: 'uid-alice', isOwner: false },
    ['breath', 'gasp'],
  );
  assert.ok(updated);
  assert.deepEqual(updated.naturalVoiceTags, ['breath', 'gasp']);
  assert.equal('keyHash' in updated, false);
  const verifiedAfterUpdate = await store.verifyKey(restricted.secret);
  assert.deepEqual(verifiedAfterUpdate?.naturalVoiceTags, ['breath', 'gasp']);

  await assert.rejects(
    () => store.updatePersonalKeyTags(restricted.key.id, { uid: 'uid-alice', isOwner: false }, ['invalid']),
    KeyInputError,
  );

  // Revoked key cannot be updated
  await store.revokeKey(restricted.key.id, { uid: 'uid-alice', isOwner: false, expectedKind: 'personal' });
  await assert.rejects(
    () => store.updatePersonalKeyTags(restricted.key.id, { uid: 'uid-alice', isOwner: false }, ['breath']),
    KeyInputError,
  );

  // Service key stores & updates naturalVoiceTags
  const svc = await store.createServiceKey({
    ownerUid: 'uid-owner',
    ownerEmail: 'owner@example.com',
    name: 'LINE AutoCut Quiet',
    naturalVoiceTags: ['breath', 'sigh'],
  });
  assert.deepEqual(svc.key.naturalVoiceTags, ['breath', 'sigh']);
  const verifiedSvc = await store.verifyKey(svc.secret);
  assert.deepEqual(verifiedSvc?.naturalVoiceTags, ['breath', 'sigh']);

  const updatedSvc = await store.updateServiceKey(svc.key.id, { naturalVoiceTags: ['breath'] });
  assert.deepEqual(updatedSvc.naturalVoiceTags, ['breath']);
  assert.equal(updatedSvc.dailyCostCapThb, DEFAULT_SERVICE_DAILY_CAP_THB);

  await assert.rejects(
    () => store.updateServiceKey(svc.key.id, { naturalVoiceTags: ['scream'] as unknown as ('breath' | 'sigh' | 'laugh' | 'gasp')[] }),
    KeyInputError,
  );
});

test('SEC-003: createFirestoreApiKeyStore caches negative lookups with TTL and bounded size', async () => {
  let hashGetCalls = 0;
  const mockDb = {
    collection(name: string) {
      return {
        doc(_id: string) {
          return {
            async get() {
              if (name === 'apiKeyHashes') hashGetCalls += 1;
              return { exists: false, data: () => undefined };
            },
          };
        },
      };
    },
  };

  const store = createFirestoreApiKeyStore(mockDb as never, {
    negativeCacheTtlMs: 5_000,
    negativeCacheMaxEntries: 2,
  });

  const bogusA = `vxk_${'a'.repeat(32)}`;
  const bogusB = `vxk_${'b'.repeat(32)}`;
  const bogusC = `vxk_${'c'.repeat(32)}`;

  // First lookup hits Firestore; repeated lookups within TTL hit negative cache
  assert.equal(await store.verifyKey(bogusA, 1_000), null);
  assert.equal(await store.verifyKey(bogusA, 2_000), null);
  assert.equal(await store.verifyKey(bogusA, 5_999), null);
  assert.equal(hashGetCalls, 1);

  // After TTL expires, it queries Firestore again
  assert.equal(await store.verifyKey(bogusA, 6_001), null);
  assert.equal(hashGetCalls, 2);

  // Bounded size (maxEntries = 2): adding B and C evicts oldest entry (A)
  assert.equal(await store.verifyKey(bogusB, 6_100), null);
  assert.equal(await store.verifyKey(bogusC, 6_200), null);
  assert.equal(hashGetCalls, 4);

  // B and C are still cached
  assert.equal(await store.verifyKey(bogusB, 6_300), null);
  assert.equal(await store.verifyKey(bogusC, 6_300), null);
  assert.equal(hashGetCalls, 4);

  // A was evicted so looking it up again queries Firestore
  assert.equal(await store.verifyKey(bogusA, 6_300), null);
  assert.equal(hashGetCalls, 5);
});

test('SEC-014: createFirestoreApiKeyStore enforces max active keys atomically inside transaction', async () => {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  const getCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  let txLock: Promise<unknown> = Promise.resolve();
  const mockDb = {
    collection(name: string) {
      return {
        doc(id: string) {
          return {
            _col: name,
            _id: id,
            async get() {
              const data = getCol(name).get(id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
                get: (field: string) => (data ? data[field] : undefined),
              };
            },
            async delete() {
              getCol(name).delete(id);
            },
          };
        },
        where(field: string, _op: string, value: unknown) {
          return {
            _col: name,
            _field: field,
            _value: value,
            async get() {
              const docs = [...getCol(name).entries()]
                .filter(([, d]) => d[field] === value)
                .map(([id, d]) => ({
                  id,
                  ref: { _col: name, _id: id },
                  data: () => ({ ...d }),
                  get: (f: string) => d[f],
                }));
              return { docs };
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      try {
        const tx = {
          async get(refOrQuery: { _col: string; _id?: string; _field?: string; _value?: unknown }) {
            if (refOrQuery._id !== undefined) {
              const data = getCol(refOrQuery._col).get(refOrQuery._id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
                get: (field: string) => (data ? data[field] : undefined),
              };
            }
            const docs = [...getCol(refOrQuery._col).entries()]
              .filter(([, d]) => d[refOrQuery._field!] === refOrQuery._value)
              .map(([id, d]) => ({
                id,
                data: () => ({ ...d }),
                get: (f: string) => d[f],
              }));
            return { docs };
          },
          create(ref: { _col: string; _id: string }, data: Record<string, unknown>) {
            const col = getCol(ref._col);
            if (col.has(ref._id)) throw new Error('ALREADY_EXISTS');
            col.set(ref._id, { ...data });
          },
          set(ref: { _col: string; _id: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
            const col = getCol(ref._col);
            const cur = opts?.merge ? col.get(ref._id) ?? {} : {};
            col.set(ref._id, { ...cur, ...data });
          },
          update(ref: { _col: string; _id: string }, patch: Record<string, unknown>) {
            const col = getCol(ref._col);
            const cur = col.get(ref._id);
            if (!cur) throw new Error('NOT_FOUND');
            col.set(ref._id, { ...cur, ...patch });
          },
          delete(ref: { _col: string; _id: string }) {
            getCol(ref._col).delete(ref._id);
          },
        };
        return await fn(tx);
      } finally {
        release();
      }
    },
  };

  const store = createFirestoreApiKeyStore(mockDb as never);

  // Concurrent personal key creations: 24 parallel calls -> exactly 20 succeed, 4 fail
  const personalResults = await Promise.allSettled(
    Array.from({ length: MAX_ACTIVE_PERSONAL_KEYS + 4 }, (_, i) =>
      store.createPersonalKey({
        ownerUid: 'u_atomic',
        ownerEmail: 'atomic@example.com',
        name: `Key ${i}`,
      }),
    ),
  );
  const personalOk = personalResults.filter((r) => r.status === 'fulfilled');
  const personalFail = personalResults.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(personalOk.length, MAX_ACTIVE_PERSONAL_KEYS);
  assert.equal(personalFail.length, 4);
  assert.ok(personalFail.every((r) => r.reason instanceof KeyInputError));

  // Revoking one personal key decrements the counter and allows creating 1 more
  const firstId = (personalOk[0] as PromiseFulfilledResult<{ key: { id: string } }>).value.key.id;
  assert.equal(await store.revokeKey(firstId, { uid: 'u_atomic', isOwner: false, expectedKind: 'personal' }), true);
  const replacement = await store.createPersonalKey({
    ownerUid: 'u_atomic',
    ownerEmail: 'atomic@example.com',
    name: 'Replacement',
  });
  assert.ok(replacement.key.id);

  // Concurrent service key creations: 23 parallel calls -> exactly 20 succeed, 3 fail
  const svcResults = await Promise.allSettled(
    Array.from({ length: 23 }, (_, i) =>
      store.createServiceKey({
        ownerUid: 'u_owner',
        ownerEmail: 'owner@example.com',
        name: `Service ${i}`,
      }),
    ),
  );
  const svcOk = svcResults.filter((r) => r.status === 'fulfilled');
  const svcFail = svcResults.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(svcOk.length, 20);
  assert.equal(svcFail.length, 3);
  assert.ok(svcFail.every((r) => r.reason instanceof KeyInputError));
});
