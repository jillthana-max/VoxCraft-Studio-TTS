import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSlidingWindowLimiter,
  extractBearerToken,
  extractBotApiKey,
  parseEmailList,
  parsePublicSignup,
  resolveRole,
  verifyBotApiKey,
} from './authGuard.ts';

const OWNER = 'owner@example.com';
const owners = parseEmailList('Owner@Example.com');
const trusted = parseEmailList('friend@example.com');
const NOBODY = new Set<string>();
const beta = parseEmailList('beta@example.com, owner@example.com');

test('parseEmailList lowercases, splits on comma/semicolon/newline and drops non-emails', () => {
  const list = parseEmailList('Friend@Example.com, teammate@studio.io ; invalid-entry');
  assert.deepEqual([...list].sort(), ['friend@example.com', 'teammate@studio.io']);
  assert.equal(parseEmailList(undefined).size, 0);
  assert.equal(parseEmailList('').size, 0);
});

test('resolveRole gives owner for OWNER_EMAILS', () => {
  assert.equal(resolveRole({ email: 'OWNER@example.com', email_verified: true }, owners, trusted, NOBODY, false), 'owner');
});

test('resolveRole gives trusted for ALLOWED_EMAILS', () => {
  assert.equal(resolveRole({ email: 'friend@example.com', email_verified: true }, owners, trusted, NOBODY, false), 'trusted');
});

test('resolveRole returns null for strangers when public signup is off', () => {
  assert.equal(resolveRole({ email: 'stranger@example.com', email_verified: true }, owners, trusted, NOBODY, false), null);
});

test('resolveRole gives user for strangers when public signup is on', () => {
  assert.equal(resolveRole({ email: 'stranger@example.com', email_verified: true }, owners, trusted, NOBODY, true), 'user');
});

test('resolveRole returns null for unverified email even if listed', () => {
  assert.equal(resolveRole({ email: OWNER, email_verified: false }, owners, trusted, NOBODY, true), null);
  assert.equal(resolveRole({ email_verified: true }, owners, trusted, NOBODY, true), null);
});

test('resolveRole fails closed with empty lists and signup off', () => {
  assert.equal(resolveRole({ email: OWNER, email_verified: true }, new Set(), new Set(), new Set(), false), null);
});

test('parsePublicSignup is true only for "true" or "1"', () => {
  assert.equal(parsePublicSignup('true'), true);
  assert.equal(parsePublicSignup('1'), true);
  for (const v of [undefined, '', 'false', 'yes', '0']) assert.equal(parsePublicSignup(v), false, String(v));
});

test('extractBearerToken extracts valid Bearer JWTs and rejects malformed headers', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('bearer   tok123  '), 'tok123');
  assert.equal(extractBearerToken('Basic dXNlcjpwYXNz'), null);
  assert.equal(extractBearerToken('Bearer   '), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('extractBotApiKey and verifyBotApiKey enforce minimum length and constant-time matching', () => {
  const secret = 'voxcraft-bot-super-secret-2026';
  assert.equal(extractBotApiKey({ 'x-bot-api-key': secret }), secret);
  assert.equal(extractBotApiKey({ authorization: `Bearer ${secret}` }), secret);
  assert.equal(extractBotApiKey({}), null);

  assert.equal(verifyBotApiKey(secret, secret), true);
  assert.equal(verifyBotApiKey('wrong-key-1234567890', secret), false);
  // Fail closed when env key is empty or too short (<16 chars)
  assert.equal(verifyBotApiKey('', ''), false);
  assert.equal(verifyBotApiKey('shortkey', 'shortkey'), false);
  assert.equal(verifyBotApiKey(secret, undefined), false);
});

test('createSlidingWindowLimiter blocks bursts over limit and recovers after window elapses', () => {
  const limiter = createSlidingWindowLimiter({ windowMs: 10_000, maxRequests: 2 });
  const r1 = limiter.check('uid-1', 1000);
  const r2 = limiter.check('uid-1', 2000);
  const r3 = limiter.check('uid-1', 3000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 8);

  // Another user is unaffected
  assert.equal(limiter.check('uid-2', 3000).allowed, true);

  // Original user allowed again once window passes
  const r4 = limiter.check('uid-1', 12_000);
  assert.equal(r4.allowed, true);
});

test('USER_EMAILS gets role user while public signup is off', () => {
  assert.equal(resolveRole({ email: 'Beta@Example.com', email_verified: true }, owners, trusted, beta, false), 'user');
  assert.equal(resolveRole({ email: 'stranger@example.com', email_verified: true }, owners, trusted, beta, false), null);
});

test('owner wins over USER_EMAILS when listed in both', () => {
  assert.equal(resolveRole({ email: OWNER, email_verified: true }, owners, trusted, beta, false), 'owner');
});
