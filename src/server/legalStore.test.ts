import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkApiKeyLegalAcceptance,
  createCachedLegalStore,
  createMemoryLegalStore,
  validateLegalAcceptPayload,
} from './legalStore.ts';
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  VOICE_CLONE_CONSENT_VERSION,
  buildLegalStatus,
} from '../shared/legal/versions.ts';

test('legalStore records app and voice-clone acceptances per user with timestamps', async () => {
  const store = createMemoryLegalStore();
  assert.equal(await store.get('u1'), null);

  const rec1 = await store.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, 1_700_000_000_000);
  assert.equal(rec1.termsVersion, LEGAL_TERMS_VERSION);
  assert.equal(rec1.termsAcceptedAtMs, 1_700_000_000_000);
  assert.equal(rec1.privacyVersion, LEGAL_PRIVACY_VERSION);
  assert.equal(rec1.voiceCloneVersion, undefined);

  // Other user is unaffected
  assert.equal(await store.get('u2'), null);

  const rec2 = await store.acceptVoiceClone('u1', VOICE_CLONE_CONSENT_VERSION, 1_700_000_005_000);
  assert.equal(rec2.termsVersion, LEGAL_TERMS_VERSION);
  assert.equal(rec2.voiceCloneVersion, VOICE_CLONE_CONSENT_VERSION);
  assert.equal(rec2.voiceCloneAcceptedAtMs, 1_700_000_005_000);

  const status = buildLegalStatus(await store.get('u1'));
  assert.equal(status.needsAppAcceptance, false);
  assert.equal(status.needsVoiceCloneAcceptance, false);
});

test('validateLegalAcceptPayload rejects mismatched or missing versions', () => {
  assert.equal(validateLegalAcceptPayload(null).ok, false);
  assert.equal(validateLegalAcceptPayload({ scope: 'app', termsVersion: 'old', privacyVersion: LEGAL_PRIVACY_VERSION }).ok, false);
  assert.equal(validateLegalAcceptPayload({ scope: 'voice_clone', voiceCloneVersion: 'old' }).ok, false);

  const appOk = validateLegalAcceptPayload({
    scope: 'app',
    termsVersion: LEGAL_TERMS_VERSION,
    privacyVersion: LEGAL_PRIVACY_VERSION,
  });
  assert.equal(appOk.ok, true);

  const vcOk = validateLegalAcceptPayload({
    scope: 'voice_clone',
    voiceCloneVersion: VOICE_CLONE_CONSENT_VERSION,
  });
  assert.equal(vcOk.ok, true);
});

test('legalStore retention marks account deleted and expires after 1 year', async () => {
  const store = createMemoryLegalStore();
  const t0 = 1_700_000_000_000;
  const oneYear = 365 * 24 * 60 * 60 * 1000;
  await store.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, t0);
  await store.markAccountDeleted('u1', t0, oneYear);

  assert.deepEqual(await store.listExpiredDeleted(t0 + oneYear - 1), []);
  const expired = await store.listExpiredDeleted(t0 + oneYear);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].uid, 'u1');

  await store.hardDelete('u1');
  assert.equal(await store.get('u1'), null);
});

test('SEC-008: checkApiKeyLegalAcceptance blocks personal_key until current Terms/Privacy are accepted and exempts service_key', async () => {
  const store = createMemoryLegalStore();

  // Personal key owner has not accepted yet -> 403 LEGAL_ACCEPTANCE_REQUIRED
  const blockedRest = await checkApiKeyLegalAcceptance(
    { actor: 'personal_key', uid: 'u1' },
    store,
    { path: '/bot/speak', method: 'POST' },
  );
  assert.equal(blockedRest.allowed, false);
  if (!blockedRest.allowed) {
    assert.equal(blockedRest.status, 403);
    assert.equal(blockedRest.code, 'LEGAL_ACCEPTANCE_REQUIRED');
    assert.match(blockedRest.error, /sign in/i);
  }

  // Personal key on /mcp (no path) -> also 403
  const blockedMcp = await checkApiKeyLegalAcceptance({ actor: 'personal_key', uid: 'u1' }, store);
  assert.equal(blockedMcp.allowed, false);

  // Old legal version -> still blocked
  await store.acceptApp('u1', 'old-v0', LEGAL_PRIVACY_VERSION);
  const blockedOld = await checkApiKeyLegalAcceptance({ actor: 'personal_key', uid: 'u1' }, store);
  assert.equal(blockedOld.allowed, false);

  // Service key (owner-run LINE AutoCut) is exempt even without acceptance
  const serviceOk = await checkApiKeyLegalAcceptance({ actor: 'service_key', uid: 'owner1' }, store);
  assert.equal(serviceOk.allowed, true);

  // After accepting current versions, personal key is allowed
  await store.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION);
  const allowedAfter = await checkApiKeyLegalAcceptance(
    { actor: 'personal_key', uid: 'u1' },
    store,
    { path: '/bot/speak', method: 'POST' },
  );
  assert.equal(allowedAfter.allowed, true);
});

test('SEC-008: createCachedLegalStore caches reads within TTL, bounds size, and refreshes on accept/delete', async () => {
  const inner = createMemoryLegalStore();
  let reads = 0;
  const counted = {
    ...inner,
    async get(uid: string) {
      reads += 1;
      return inner.get(uid);
    },
  };
  let clock = 1_000_000;
  const cached = createCachedLegalStore(counted, { ttlMs: 60_000, maxEntries: 2, now: () => clock });

  await cached.get('u1');
  await cached.get('u1');
  assert.equal(reads, 1);

  // Accepting updates cache immediately without waiting for TTL
  await cached.acceptApp('u1', LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, clock);
  const rec = await cached.get('u1');
  assert.equal(rec?.termsVersion, LEGAL_TERMS_VERSION);
  assert.equal(reads, 1);

  // Bounded cache evicts oldest when exceeding maxEntries=2
  await cached.get('u2');
  await cached.get('u3'); // evicts u1
  assert.equal(reads, 3);
  await cached.get('u1'); // cache miss -> reads again
  assert.equal(reads, 4);

  // TTL expiration triggers fresh read
  clock += 60_001;
  await cached.get('u1');
  assert.equal(reads, 5);
});
