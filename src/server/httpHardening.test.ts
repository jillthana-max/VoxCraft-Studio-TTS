import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyLimitFor, securityHeaders } from './httpHardening.ts';

test('bodyLimitFor gives 35mb only to transcribe and replicate', () => {
  assert.equal(bodyLimitFor('/api/tts/transcribe'), '35mb');
  assert.equal(bodyLimitFor('/api/voices/replicate'), '35mb');
  for (const p of ['/api/tts/speak', '/api/bot/speak', '/mcp', '/api/voices/design', '/']) {
    assert.equal(bodyLimitFor(p), '1mb', p);
  }
});

test('slip upload path gets 12mb', () => {
  assert.equal(bodyLimitFor('/api/credits/slips'), '12mb');
  assert.equal(bodyLimitFor('/api/credits'), '1mb');
});

test('securityHeaders sets HSTS, frame denial, nosniff, referrer policy and report-only CSP', () => {
  const headers: Record<string, string> = {};
  let nextCalled = false;
  securityHeaders(
    {} as never,
    { setHeader: (k: string, v: string) => (headers[k.toLowerCase()] = v) } as never,
    () => (nextCalled = true),
  );
  assert.ok(nextCalled);
  assert.equal(headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  const csp = headers['content-security-policy-report-only'];
  assert.ok(csp, 'report-only CSP present');
  for (const part of ["frame-ancestors 'none'", 'https://*.googleapis.com', 'https://*.firebaseapp.com', 'blob:']) {
    assert.ok(csp.includes(part), part);
  }
  assert.equal(headers['content-security-policy'], undefined, 'CSP is not enforced yet');
  const scriptSrc = csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith('script-src '));
  assert.ok(scriptSrc, 'script-src directive present');
  assert.equal(scriptSrc.includes("'unsafe-inline'"), false, "script-src must not allow 'unsafe-inline' (SEC-012)");
});
