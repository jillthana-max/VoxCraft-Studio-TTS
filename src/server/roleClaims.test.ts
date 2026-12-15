import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoleClaimRevoker, isRoleDowngrade, syncRoleClaim } from './roleClaims.ts';

function fakeAuth(initial: Record<string, unknown> | undefined) {
  let current = initial ? { ...initial } : undefined;
  let getCalls = 0;
  const sets: Array<[string, Record<string, unknown>]> = [];
  const revokes: string[] = [];
  return {
    get getCalls() {
      return getCalls;
    },
    sets,
    revokes,
    auth: {
      getUser: async (_uid: string) => {
        getCalls += 1;
        return { customClaims: current ? { ...current } : undefined };
      },
      setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
        sets.push([uid, { ...claims }]);
        current = { ...claims };
      },
      revokeRefreshTokens: async (uid: string) => {
        revokes.push(uid);
      },
    },
  };
}

test('syncRoleClaim sets vcRole and keeps other claims', async () => {
  const { auth, sets, revokes } = fakeAuth({ other: 1 });
  assert.equal(await syncRoleClaim(auth, 'u1', 'owner'), true);
  assert.deepEqual(sets, [['u1', { other: 1, vcRole: 'owner' }]]);
  assert.deepEqual(revokes, []);
});

test('syncRoleClaim sets vcRole when the user has no claims yet', async () => {
  const { auth, sets, revokes } = fakeAuth(undefined);
  assert.equal(await syncRoleClaim(auth, 'u2', 'trusted'), true);
  assert.deepEqual(sets, [['u2', { vcRole: 'trusted' }]]);
  assert.deepEqual(revokes, []);
});

test('syncRoleClaim does nothing when vcRole already matches', async () => {
  const { auth, sets, revokes } = fakeAuth({ vcRole: 'owner' });
  assert.equal(await syncRoleClaim(auth, 'u1', 'owner'), false);
  assert.deepEqual(sets, []);
  assert.deepEqual(revokes, []);
});

test('SEC-009: syncRoleClaim revokes refresh tokens on role downgrade (not on upgrade)', async () => {
  assert.equal(isRoleDowngrade('owner', 'trusted'), true);
  assert.equal(isRoleDowngrade('owner', 'user'), true);
  assert.equal(isRoleDowngrade('trusted', 'user'), true);
  assert.equal(isRoleDowngrade('user', 'trusted'), false);
  assert.equal(isRoleDowngrade('trusted', 'owner'), false);
  assert.equal(isRoleDowngrade('owner', 'owner'), false);

  const down = fakeAuth({ vcRole: 'owner', keep: true });
  assert.equal(await syncRoleClaim(down.auth, 'u1', 'user'), true);
  assert.deepEqual(down.sets, [['u1', { keep: true, vcRole: 'user' }]]);
  assert.deepEqual(down.revokes, ['u1']);

  const up = fakeAuth({ vcRole: 'user' });
  assert.equal(await syncRoleClaim(up.auth, 'u2', 'owner'), true);
  assert.deepEqual(up.sets, [['u2', { vcRole: 'owner' }]]);
  assert.deepEqual(up.revokes, []);
});

test('SEC-009: revokeIfClaimPresent clears vcRole, preserves other claims, revokes tokens, and guards against loops', async () => {
  let clock = 1_000_000;
  const revoker = createRoleClaimRevoker({ cooldownMs: 60_000, now: () => clock });
  const fake = fakeAuth({ vcRole: 'trusted', customFlag: 'yes' });

  // No tokenRole claim -> no-op (never calls Auth admin)
  assert.equal(await revoker.revokeIfClaimPresent(fake.auth, 'u1', undefined), false);
  assert.equal(fake.getCalls, 0);

  // Stale token still carries vcRole -> clears vcRole and revokes refresh tokens
  assert.equal(await revoker.revokeIfClaimPresent(fake.auth, 'u1', 'trusted'), true);
  assert.deepEqual(fake.sets, [['u1', { customFlag: 'yes' }]]);
  assert.deepEqual(fake.revokes, ['u1']);
  assert.equal(fake.getCalls, 1);

  // Repeated request with the same stale token within cooldown -> guarded (no extra Auth calls)
  assert.equal(await revoker.revokeIfClaimPresent(fake.auth, 'u1', 'trusted'), false);
  assert.equal(fake.getCalls, 1);
  assert.equal(fake.sets.length, 1);
  assert.equal(fake.revokes.length, 1);

  // Even after cooldown expires, getUser sees vcRole is already gone -> no duplicate set/revoke
  clock += 60_001;
  assert.equal(await revoker.revokeIfClaimPresent(fake.auth, 'u1', 'trusted'), false);
  assert.equal(fake.getCalls, 2);
  assert.equal(fake.sets.length, 1);
  assert.equal(fake.revokes.length, 1);
});

test('SEC-009: syncDowngradeIfNeeded runs only on downgrade and guards against repeat calls', async () => {
  const revoker = createRoleClaimRevoker();
  const fake = fakeAuth({ vcRole: 'owner' });

  // Same role -> no-op
  assert.equal(await revoker.syncDowngradeIfNeeded(fake.auth, 'u1', 'owner', 'owner'), false);
  assert.equal(fake.getCalls, 0);

  // Downgrade owner -> user -> updates claim & revokes refresh tokens once
  assert.equal(await revoker.syncDowngradeIfNeeded(fake.auth, 'u1', 'owner', 'user'), true);
  assert.deepEqual(fake.sets, [['u1', { vcRole: 'user' }]]);
  assert.deepEqual(fake.revokes, ['u1']);

  // Repeated request with stale owner token -> guarded by cooldown
  assert.equal(await revoker.syncDowngradeIfNeeded(fake.auth, 'u1', 'owner', 'user'), false);
  assert.equal(fake.sets.length, 1);
});
