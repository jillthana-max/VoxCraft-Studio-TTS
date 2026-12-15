import test from 'node:test';
import assert from 'node:assert/strict';
import { checkVoiceAccess, collectVoiceRefs, voiceLimitFor, type VoiceRecord } from './voiceOwnership.ts';

const registry = new Map<string, VoiceRecord>([
  ['voice_a', { voiceRef: 'voice_a', ownerUid: 'u1', kind: 'replicated', displayName: 'A', createdAtMs: 1 }],
  ['voice_b', { voiceRef: 'voice_b', ownerUid: 'u2', kind: 'designed', displayName: 'B', createdAtMs: 1 }],
  ['voice_gone', { voiceRef: 'voice_gone', ownerUid: 'u1', kind: 'replicated', displayName: 'G', createdAtMs: 1, deletedAtMs: 5 }],
]);
const lookup = async (ref: string) => registry.get(ref) ?? null;

test('prebuilt voices are usable by anyone', async () => {
  assert.deepEqual(await checkVoiceAccess(['Kore', 'Puck'], { uid: 'x', role: 'user' }, lookup), { ok: true });
});

test('registered custom voice is usable by its owner only', async () => {
  assert.deepEqual(await checkVoiceAccess(['voice_a'], { uid: 'u1', role: 'trusted' }, lookup), { ok: true });
  assert.deepEqual(await checkVoiceAccess(['voice_a'], { uid: 'u2', role: 'trusted' }, lookup), { ok: false, voiceRef: 'voice_a' });
  // even the studio owner cannot use another account's registered voice
  assert.deepEqual(await checkVoiceAccess(['voice_a'], { uid: 'boss', role: 'owner' }, lookup), { ok: false, voiceRef: 'voice_a' });
});

test('unregistered custom voice is usable by owner only', async () => {
  assert.deepEqual(await checkVoiceAccess(['voice_legacy'], { uid: 'boss', role: 'owner' }, lookup), { ok: true });
  assert.deepEqual(await checkVoiceAccess(['voice_legacy'], { uid: 'u1', role: 'trusted' }, lookup), { ok: false, voiceRef: 'voice_legacy' });
});

test('deleted voice is denied even to its owner', async () => {
  assert.deepEqual(await checkVoiceAccess(['voice_gone'], { uid: 'u1', role: 'owner' }, lookup), { ok: false, voiceRef: 'voice_gone' });
});

test('collectVoiceRefs includes secondary only in dual mode', () => {
  assert.deepEqual(collectVoiceRefs({ voiceRef: 'voice_a', secondaryVoiceRef: 'voice_b', mode: 'dual' }), ['voice_a', 'voice_b']);
  assert.deepEqual(collectVoiceRefs({ voiceRef: 'voice_a', secondaryVoiceRef: 'voice_b', mode: 'single' }), ['voice_a']);
  assert.deepEqual(collectVoiceRefs({ voiceRef: '  ' }), []);
});

test('dual request is denied when only the secondary voice is foreign', async () => {
  const refs = collectVoiceRefs({ voiceRef: 'voice_a', secondaryVoiceRef: 'voice_b', mode: 'dual' });
  assert.deepEqual(await checkVoiceAccess(refs, { uid: 'u1', role: 'trusted' }, lookup), { ok: false, voiceRef: 'voice_b' });
});

test('voiceLimitFor exempts owner and reads VOICE_LIMIT_PER_USER', () => {
  assert.equal(voiceLimitFor('owner', {}), Infinity);
  assert.equal(voiceLimitFor('trusted', {}), 5);
  assert.equal(voiceLimitFor('user', { VOICE_LIMIT_PER_USER: '2' }), 2);
  assert.equal(voiceLimitFor('user', { VOICE_LIMIT_PER_USER: 'abc' }), 5);
});

test('finalizeVoiceCreation retries registration and does not roll back when it succeeds', async () => {
  const { finalizeVoiceCreation } = await import('./voiceOwnership.ts');
  let tries = 0;
  let rolledBack = 0;
  await finalizeVoiceCreation(
    async () => {
      tries += 1;
      if (tries === 1) throw new Error('transient');
    },
    async () => {
      rolledBack += 1;
    },
  );
  assert.equal(tries, 2);
  assert.equal(rolledBack, 0);
});

test('finalizeVoiceCreation rolls back the Gemini voice and throws when registration keeps failing', async () => {
  const { finalizeVoiceCreation, VoiceRegistrationError } = await import('./voiceOwnership.ts');
  let rolledBack = 0;
  await assert.rejects(
    finalizeVoiceCreation(
      async () => {
        throw new Error('firestore down');
      },
      async () => {
        rolledBack += 1;
      },
    ),
    VoiceRegistrationError,
  );
  assert.equal(rolledBack, 1);
});

test('finalizeVoiceCreation rolls back immediately without retrying on VoiceLimitError', async () => {
  const { finalizeVoiceCreation, VoiceLimitError } = await import('./voiceOwnership.ts');
  let tries = 0;
  let rolledBack = 0;
  await assert.rejects(
    finalizeVoiceCreation(
      async () => {
        tries += 1;
        throw new VoiceLimitError(5);
      },
      async () => {
        rolledBack += 1;
      },
    ),
    (err: unknown) => err instanceof VoiceLimitError && err.limit === 5,
  );
  assert.equal(tries, 1);
  assert.equal(rolledBack, 1);
});
