import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountDisplayName,
  checkNewPassword,
  loginEmailForUsername,
  normalizeUsername,
  signInErrorKey,
  usernameFromLoginEmail,
} from './loginAccount.ts';

test('usernames are trimmed and lower-cased; bad ones are rejected', () => {
  assert.equal(normalizeUsername('  Tester '), 'tester');
  assert.equal(normalizeUsername('my_user-01'), 'my_user-01');
  for (const bad of ['', 'ab', '-abc', 'abc-', 'a b c', 'ผู้ใช้', 'a@b.co', 'a..b', 'x'.repeat(33), null, 5]) {
    assert.equal(normalizeUsername(bad), null, String(bad));
  }
});

test('username and internal login email convert both ways', () => {
  const email = loginEmailForUsername('tester');
  assert.match(email, /\.invalid$/); // RFC 2606: can never receive mail
  assert.equal(usernameFromLoginEmail(email.toUpperCase()), 'tester');
  assert.equal(usernameFromLoginEmail('tester@example.com'), null);
  assert.equal(usernameFromLoginEmail(`tester@x.${email.split('@')[1]}`), null);
  assert.equal(usernameFromLoginEmail(undefined), null);
});

test('screens show the username instead of the internal email', () => {
  assert.equal(accountDisplayName(loginEmailForUsername('tester')), 'tester');
  assert.equal(accountDisplayName('someone@example.com'), 'someone@example.com');
  assert.equal(accountDisplayName(null), null);
});

test('passwords: 8+ for paying testers, 12+ for roles that spend for free', () => {
  assert.equal(checkNewPassword('tester', 'tester', 'user'), 'TOO_SHORT');
  assert.equal(checkNewPassword('12345678', 'tester', 'user'), null);
  assert.equal(checkNewPassword('tester-01', 'Tester-01', 'user'), 'SAME_AS_USERNAME');
  assert.equal(checkNewPassword('12345678', 'boss', 'owner'), 'TOO_SHORT');
  assert.equal(checkNewPassword('12345678', 'boss', 'trusted'), 'TOO_SHORT');
  assert.equal(checkNewPassword('123456789012', 'boss', 'owner'), null);
  assert.equal(checkNewPassword('x'.repeat(129), 'boss', 'owner'), 'TOO_LONG');
  assert.equal(checkNewPassword(undefined, 'boss', 'owner'), 'TOO_SHORT');
});

test('sign-in errors do not reveal whether a username exists', () => {
  assert.equal(signInErrorKey('auth/user-not-found'), signInErrorKey('auth/wrong-password'));
  assert.equal(signInErrorKey('auth/invalid-credential'), 'authErrWrongPassword');
  assert.equal(signInErrorKey('auth/too-many-requests'), 'authErrTooMany');
  assert.equal(signInErrorKey('auth/operation-not-allowed'), 'authErrNotEnabled');
  assert.equal(signInErrorKey(undefined), 'authErrUnknown');
});
