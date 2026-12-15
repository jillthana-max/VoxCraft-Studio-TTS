import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeApiRequest, needsTokenRefresh, requiresAppLegalAcceptance } from './apiAccess.ts';

const user = (role: 'owner' | 'trusted' | 'user') => ({ actor: 'user' as const, role });
const bot = { actor: 'bot' as const, role: 'owner' as const };

test('owner-only routes are refused to trusted users whatever the letter case', () => {
  for (const path of ['/bot/history', '/BOT/HISTORY', '/Bot/history/abc/audio', '/bot/USAGE/reset']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...user('trusted') }), { ok: false, status: 403, code: 'OWNER_ONLY' }, path);
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...user('owner') }), { ok: true }, path);
  }
});

test('owner-only and session routes are refused to the bot key', () => {
  assert.equal(authorizeApiRequest({ path: '/Bot/History', method: 'GET', ...bot }).ok, false);
  assert.equal(authorizeApiRequest({ path: '/AUTH/me', method: 'GET', ...bot }).ok, false);
});

test('user may call paid endpoints (credits are checked by the route)', () => {
  for (const path of ['/tts/speak', '/TTS/speak', '/Voices/Replicate', '/voices/DESIGN', '/tts/transcribe']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'POST', ...user('user') }), { ok: true }, path);
  }
});

test('user gets OWNER_ONLY on admin routes whatever the letter case', () => {
  for (const path of ['/admin/slips', '/Admin/Slips', '/ADMIN/pricing']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...user('user') }), { ok: false, status: 403, code: 'OWNER_ONLY' }, path);
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...user('trusted') }), { ok: false, status: 403, code: 'OWNER_ONLY' }, path);
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...user('owner') }), { ok: true }, path);
  }
  assert.deepEqual(authorizeApiRequest({ path: '/credits', method: 'GET', ...user('user') }), { ok: true });
});

test('bot key gets OWNER_AUTH_REQUIRED on /credits and /admin', () => {
  for (const path of ['/credits', '/Credits/slips', '/admin/slips', '/ADMIN']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'GET', ...bot }), { ok: false, status: 403, code: 'OWNER_AUTH_REQUIRED' }, path);
  }
});

test('bot speak is for the bot key and the owner only', () => {
  assert.deepEqual(authorizeApiRequest({ path: '/bot/speak', method: 'POST', ...bot }), { ok: true });
  assert.deepEqual(authorizeApiRequest({ path: '/bot/speak', method: 'POST', ...user('owner') }), { ok: true });
  assert.deepEqual(authorizeApiRequest({ path: '/Bot/Speak', method: 'POST', ...user('trusted') }), { ok: false, status: 403, code: 'OWNER_ONLY' });
});

test('trusted users may use the studio', () => {
  assert.deepEqual(authorizeApiRequest({ path: '/tts/speak', method: 'POST', ...user('trusted') }), { ok: true });
  assert.deepEqual(authorizeApiRequest({ path: '/auth/me', method: 'GET', ...user('trusted') }), { ok: true });
});

test('needsTokenRefresh when the claim changed or the presented token lacks the current role', () => {
  assert.equal(needsTokenRefresh(true, 'owner', 'owner'), true);
  assert.equal(needsTokenRefresh(false, undefined, 'owner'), true); // second device, old token
  assert.equal(needsTokenRefresh(false, 'trusted', 'owner'), true);
  assert.equal(needsTokenRefresh(false, 'owner', 'owner'), false);
});

test('bot key is refused on /keys, while signed-in users of any role may manage their own keys', () => {
  assert.deepEqual(authorizeApiRequest({ path: '/keys', method: 'GET', ...bot }), {
    ok: false,
    status: 403,
    code: 'OWNER_AUTH_REQUIRED',
  });
  for (const role of ['owner', 'trusted', 'user'] as const) {
    assert.deepEqual(authorizeApiRequest({ path: '/keys', method: 'POST', ...user(role) }), { ok: true });
  }
});

test('personal_key and service_key are allow-listed to POST /bot/speak and /bot/history only', () => {
  for (const actor of ['personal_key', 'service_key'] as const) {
    assert.deepEqual(authorizeApiRequest({ path: '/bot/speak', method: 'POST', actor, role: 'user' }), { ok: true }, `${actor} POST /bot/speak`);
    assert.deepEqual(authorizeApiRequest({ path: '/BOT/Speak', method: 'POST', actor, role: 'user' }), { ok: true }, `${actor} POST /BOT/Speak`);
    assert.deepEqual(authorizeApiRequest({ path: '/bot/history', method: 'GET', actor, role: 'user' }), { ok: true }, `${actor} GET /bot/history`);
    assert.deepEqual(authorizeApiRequest({ path: '/bot/history/abc/audio', method: 'GET', actor, role: 'user' }), { ok: true }, `${actor} GET audio`);
    assert.deepEqual(authorizeApiRequest({ path: '/bot/history/abc', method: 'DELETE', actor, role: 'user' }), { ok: true }, `${actor} DELETE item`);

    const deniedCases: Array<[string, string]> = [
      ['DELETE', '/voices/voice_abc'],
      ['GET', '/voices'],
      ['GET', '/voices/preview'],
      ['POST', '/voices/replicate'],
      ['POST', '/voices/design'],
      ['POST', '/tts/speak'],
      ['POST', '/tts/naturalize'],
      ['POST', '/tts/transcribe'],
      ['DELETE', '/bot/history'],
      ['GET', '/bot/speak'],
      ['POST', '/bot/usage/reset'],
      ['GET', '/admin/service-keys'],
      ['GET', '/credits'],
      ['GET', '/keys'],
      ['GET', '/auth/me'],
      ['GET', '/legal/status'],
      ['POST', '/legal/accept'],
      ['DELETE', '/account'],
    ];
    for (const [method, path] of deniedCases) {
      assert.deepEqual(
        authorizeApiRequest({ path, method, actor, role: 'owner' }),
        { ok: false, status: 403, code: 'KEY_NOT_ALLOWED_HERE' },
        `${actor} ${method} ${path}`,
      );
    }
  }
});

test('bot key is refused on /legal and /account routes', () => {
  for (const path of ['/legal/status', '/Legal/Accept', '/account', '/ACCOUNT']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'POST', ...bot }), { ok: false, status: 403, code: 'OWNER_AUTH_REQUIRED' }, path);
  }
});

test('requiresAppLegalAcceptance exempts health, auth/me, legal, and DELETE /account only', () => {
  assert.equal(requiresAppLegalAcceptance('/health', 'GET'), false);
  assert.equal(requiresAppLegalAcceptance('/auth/me', 'GET'), false);
  assert.equal(requiresAppLegalAcceptance('/legal/status', 'GET'), false);
  assert.equal(requiresAppLegalAcceptance('/legal/accept', 'POST'), false);
  assert.equal(requiresAppLegalAcceptance('/account', 'DELETE'), false);
  assert.equal(requiresAppLegalAcceptance('/tts/speak', 'POST'), true);
  assert.equal(requiresAppLegalAcceptance('/voices/replicate', 'POST'), true);
  assert.equal(requiresAppLegalAcceptance('/credits', 'GET'), true);
});
