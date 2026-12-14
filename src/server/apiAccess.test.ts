import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeApiRequest, needsTokenRefresh } from './apiAccess.ts';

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

test('role user gets 402 on paid endpoints whatever the letter case', () => {
  for (const path of ['/tts/speak', '/TTS/speak', '/Voices/Replicate', '/voices/DESIGN', '/tts/transcribe']) {
    assert.deepEqual(authorizeApiRequest({ path, method: 'POST', ...user('user') }), { ok: false, status: 402, code: 'CREDITS_REQUIRED' }, path);
  }
  assert.deepEqual(authorizeApiRequest({ path: '/voices', method: 'GET', ...user('user') }), { ok: true });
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
