import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  DEFAULT_AUTH_FAIL_LIMIT_PER_MIN,
  DEFAULT_PREAUTH_LIMIT_PER_MIN,
  createPostAuthLargeBodyParser,
  createPreAuthGuard,
  createPreAuthJsonParser,
  parseFloodGuardConfig,
} from './floodGuards.ts';
import { expressErrorHandler } from './processGuards.ts';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('SEC-003: parseFloodGuardConfig applies generous defaults and respects env overrides', () => {
  const defaults = parseFloodGuardConfig({});
  assert.equal(defaults.preAuthLimitPerMin, DEFAULT_PREAUTH_LIMIT_PER_MIN);
  assert.equal(defaults.authFailLimitPerMin, DEFAULT_AUTH_FAIL_LIMIT_PER_MIN);

  const custom = parseFloodGuardConfig({
    PREAUTH_LIMIT_PER_MIN: '500',
    AUTH_FAIL_LIMIT_PER_MIN: '15',
  });
  assert.equal(custom.preAuthLimitPerMin, 500);
  assert.equal(custom.authFailLimitPerMin, 15);

  // Invalid / non-positive values fall back safely
  const invalid = parseFloodGuardConfig({
    PREAUTH_LIMIT_PER_MIN: '-5',
    AUTH_FAIL_LIMIT_PER_MIN: 'abc',
  });
  assert.equal(invalid.preAuthLimitPerMin, DEFAULT_PREAUTH_LIMIT_PER_MIN);
  assert.equal(invalid.authFailLimitPerMin, DEFAULT_AUTH_FAIL_LIMIT_PER_MIN);
});

test('SEC-003: pre-auth limiter enforces per-IP window and failed-auth cooldown blocks before store lookup', () => {
  const guard = createPreAuthGuard({
    preAuthLimitPerMin: 5,
    authFailLimitPerMin: 2,
    windowMs: 60_000,
  });

  // 2 failed auth attempts are allowed through to return 401, then recorded
  assert.equal(guard.checkIncoming('203.0.113.10', 1_000), null);
  assert.equal(guard.recordAuthFailure('203.0.113.10', 1_000), null);

  assert.equal(guard.checkIncoming('203.0.113.10', 2_000), null);
  assert.equal(guard.recordAuthFailure('203.0.113.10', 2_000), null);

  // 3rd request from the same IP is immediately blocked BEFORE any auth lookup
  const blocked = guard.checkIncoming('203.0.113.10', 3_000);
  assert.ok(blocked);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.code, 'AUTH_RATE_LIMITED');
  assert.ok(blocked.retryAfterSec >= 58);

  // A different IP is unaffected
  assert.equal(guard.checkIncoming('203.0.113.11', 3_000), null);

  // After the 60s window elapses, the IP recovers
  assert.equal(guard.checkIncoming('203.0.113.10', 62_000), null);
});

test('SEC-003: pre-auth IP limiter triggers 429 with Retry-After after maxRequests', () => {
  const guard = createPreAuthGuard({
    preAuthLimitPerMin: 3,
    authFailLimitPerMin: 10,
    windowMs: 60_000,
  });

  assert.equal(guard.checkIncoming('198.51.100.1', 1_000), null);
  assert.equal(guard.checkIncoming('198.51.100.1', 2_000), null);
  assert.equal(guard.checkIncoming('198.51.100.1', 3_000), null);

  const blocked = guard.checkIncoming('198.51.100.1', 4_000);
  assert.ok(blocked);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.code, 'RATE_LIMITED');
  assert.ok(blocked.retryAfterSec >= 57);
});

test('SEC-004: unauthenticated 2MB body to large-body routes is rejected with 401 before parsing; authenticated upload works', async () => {
  const app = express();
  app.set('case sensitive routing', true);

  const jsonSmall = express.json({ limit: '1mb' });
  const largeParsers = {
    '12mb': express.json({ limit: '12mb' }),
    '35mb': express.json({ limit: '35mb' }),
  };

  app.use(createPreAuthJsonParser(jsonSmall));

  // Simulated /api auth gate (runs BEFORE large-body parsers)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (req.headers.authorization !== 'Bearer valid-test-token') {
      res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Authentication required.' });
      return;
    }
    next();
  });

  // Post-auth large-body parser
  app.use('/api', createPostAuthLargeBodyParser(largeParsers));

  app.post('/api/tts/transcribe', (req, res) => {
    res.json({ ok: true, len: String(req.body?.audioBase64 ?? '').length });
  });
  app.post('/api/voices/replicate', (req, res) => {
    res.json({ ok: true, len: String(req.body?.sourceAudioBase64 ?? '').length });
  });
  app.post('/api/credits/slips', (req, res) => {
    res.json({ ok: true, len: String(req.body?.imageBase64 ?? '').length });
  });
  app.post('/api/tts/speak', (req, res) => {
    res.json({ ok: true, len: String(req.body?.text ?? '').length });
  });

  app.use(expressErrorHandler);

  await withServer(app, async (baseUrl) => {
    const twoMbPayload = JSON.stringify({ audioBase64: 'A'.repeat(2 * 1024 * 1024) });

    // 1. Unauthenticated 2MB POST to large-body routes -> rejected with 401 before parsing
    for (const p of ['/api/tts/transcribe', '/api/voices/replicate', '/api/credits/slips']) {
      const res = await fetch(`${baseUrl}${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: twoMbPayload,
      });
      assert.equal(res.status, 401, `${p} should reject unauthenticated 2MB body with 401`);
    }

    // 2. Unauthenticated 2MB POST to normal 1MB route -> rejected with 413 (cannot buffer > 1MB)
    const normalOversize = await fetch(`${baseUrl}/api/tts/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'A'.repeat(2 * 1024 * 1024) }),
    });
    assert.equal(normalOversize.status, 413);

    // 3. Authenticated valid 2MB POST to large-body routes succeeds
    const authTranscribe = await fetch(`${baseUrl}/api/tts/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token',
      },
      body: twoMbPayload,
    });
    assert.equal(authTranscribe.status, 200);
    const body = (await authTranscribe.json()) as { ok: boolean; len: number };
    assert.equal(body.ok, true);
    assert.equal(body.len, 2 * 1024 * 1024);

    // 4. Authenticated valid 2MB POST to /api/credits/slips succeeds
    const authSlip = await fetch(`${baseUrl}/api/credits/slips`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token',
      },
      body: JSON.stringify({ imageBase64: 'B'.repeat(2 * 1024 * 1024) }),
    });
    assert.equal(authSlip.status, 200);
    const slipBody = (await authSlip.json()) as { ok: boolean; len: number };
    assert.equal(slipBody.len, 2 * 1024 * 1024);

    // 5. Authenticated malformed JSON to large-body route keeps 400 status
    const badJson = await fetch(`${baseUrl}/api/tts/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token',
      },
      body: '{"broken": ',
    });
    assert.equal(badJson.status, 400);

    // 6. Authenticated oversize (>12MB) to /api/credits/slips keeps 413 status
    const oversizeSlip = await fetch(`${baseUrl}/api/credits/slips`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token',
      },
      body: JSON.stringify({ imageBase64: 'C'.repeat(13 * 1024 * 1024) }),
    });
    assert.equal(oversizeSlip.status, 413);
  });
});
