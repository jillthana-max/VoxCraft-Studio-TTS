import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSlidingWindowLimiter,
  extractBearerToken,
  extractBotApiKey,
  isAuthorizedIdentity,
  parseAllowedEmails,
  verifyBotApiKey,
} from './authGuard.ts';

const OWNER = 'owner@example.com';

test('parseAllowedEmails includes owners from OWNER_EMAILS and comma-separated extras', () => {
  const ownersOnly = parseAllowedEmails('Owner@Example.com', '');
  assert.equal(ownersOnly.has(OWNER), true);
  assert.equal(ownersOnly.size, 1);

  const extended = parseAllowedEmails(OWNER, 'Friend@Example.com, teammate@studio.io ; invalid-entry');
  assert.equal(extended.has(OWNER), true);
  assert.equal(extended.has('friend@example.com'), true);
  assert.equal(extended.has('teammate@studio.io'), true);
  assert.equal(extended.has('invalid-entry'), false);
});

test('parseAllowedEmails fails closed when OWNER_EMAILS and ALLOWED_EMAILS are empty', () => {
  assert.equal(parseAllowedEmails(undefined, undefined).size, 0);
  assert.equal(parseAllowedEmails('', '').size, 0);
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

test('isAuthorizedIdentity requires email_verified=true and allowlist membership', () => {
  const allowed = parseAllowedEmails(OWNER, 'guest@example.com');
  assert.equal(isAuthorizedIdentity({ email: OWNER, email_verified: true }, allowed), true);
  assert.equal(isAuthorizedIdentity({ email: 'OWNER@EXAMPLE.COM', email_verified: true }, allowed), true);
  assert.equal(isAuthorizedIdentity({ email: 'guest@example.com', email_verified: true }, allowed), true);
  // Spoofed/unverified email MUST be rejected
  assert.equal(isAuthorizedIdentity({ email: OWNER, email_verified: false }, allowed), false);
  assert.equal(
    isAuthorizedIdentity({ email: 'stranger@gmail.com', email_verified: true }, allowed),
    false,
  );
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
