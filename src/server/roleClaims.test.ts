import test from 'node:test';
import assert from 'node:assert/strict';
import { syncRoleClaim } from './roleClaims.ts';

function fakeAuth(existing: Record<string, unknown> | undefined) {
  const sets: Array<[string, Record<string, unknown>]> = [];
  return {
    sets,
    auth: {
      getUser: async (_uid: string) => ({ customClaims: existing }),
      setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
        sets.push([uid, claims]);
      },
    },
  };
}

test('syncRoleClaim sets vcRole and keeps other claims', async () => {
  const { auth, sets } = fakeAuth({ other: 1 });
  assert.equal(await syncRoleClaim(auth, 'u1', 'owner'), true);
  assert.deepEqual(sets, [['u1', { other: 1, vcRole: 'owner' }]]);
});

test('syncRoleClaim sets vcRole when the user has no claims yet', async () => {
  const { auth, sets } = fakeAuth(undefined);
  assert.equal(await syncRoleClaim(auth, 'u2', 'trusted'), true);
  assert.deepEqual(sets, [['u2', { vcRole: 'trusted' }]]);
});

test('syncRoleClaim does nothing when vcRole already matches', async () => {
  const { auth, sets } = fakeAuth({ vcRole: 'owner' });
  assert.equal(await syncRoleClaim(auth, 'u1', 'owner'), false);
  assert.deepEqual(sets, []);
});
