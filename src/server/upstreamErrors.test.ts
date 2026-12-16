import test from 'node:test';
import assert from 'node:assert/strict';
import { mapUpstreamError, mapUpstreamHttpStatus, redactErrorSecrets } from './upstreamErrors.ts';

test('SEC-016: redactErrorSecrets strips API keys, bearer tokens, and managed key prefixes', () => {
  const dirty =
    'GET https://generativelanguage.googleapis.com/v1beta/voices?key=AIzaSySecretKey123456789012345 failed with Bearer eyJhbGciOi.payload.sig and vxk_abcdef0123456789abcdef0123456789';
  const clean = redactErrorSecrets(dirty);
  assert.equal(clean.includes('AIzaSySecretKey'), false);
  assert.equal(clean.includes('eyJhbGciOi'), false);
  assert.equal(clean.includes('vxk_abcdef'), false);
});

test('SEC-016: mapUpstreamError returns generic messages and stable codes without leaking raw upstream text', () => {
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);

  const notFound = mapUpstreamError(new Error('404 NOT_FOUND: projects/12345/locations/global/models/secret-model'), log);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.code, 'UPSTREAM_NOT_FOUND');
  assert.equal(notFound.message.includes('projects/12345'), false);

  const internal = mapUpstreamError(new Error('500 INTERNAL: internal stack trace /opt/google/internal.cc:42'), log);
  assert.equal(internal.status, 500);
  assert.equal(internal.code, 'UPSTREAM_ERROR');
  assert.equal(internal.message.includes('/opt/google'), false);

  const auth = mapUpstreamError(new Error('403 PERMISSION_DENIED: key=AIzaSyFakeKey12345678901234567890'), log);
  assert.equal(auth.status, 403);
  assert.equal(auth.code, 'UPSTREAM_AUTH_ERROR');
  assert.equal(auth.message.includes('AIzaSyFakeKey'), false);

  const rate = mapUpstreamError(new Error('429 RESOURCE_EXHAUSTED retry in 12s'), log);
  assert.equal(rate.status, 429);
  assert.equal(rate.code, 'UPSTREAM_RATE_LIMITED');
  assert.ok(rate.message.includes('12s'));

  assert.equal(logs.length, 4);
  assert.equal(logs.some((l) => l.includes('AIzaSyFakeKey')), false, 'logged lines must also redact secrets');
});

test('SEC-016: mapUpstreamHttpStatus preserves status code and returns generic message', () => {
  const logs: string[] = [];
  const res = mapUpstreamHttpStatus(400, 'Detailed Google internal proto error for voice/123', 'voices/replicate', (m) =>
    logs.push(m),
  );
  assert.equal(res.status, 400);
  assert.equal(res.code, 'UPSTREAM_BAD_REQUEST');
  assert.equal(res.message.includes('proto error'), false);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('voices/replicate'));
});

test('voice replication verification failures get specific codes instead of a generic 400', () => {
  const quiet = () => undefined;
  const consent = mapUpstreamHttpStatus(
    400,
    'Consent flow failed. Please follow instructions at https://ai.google.dev/gemini-api/docs/speech-generation for troubleshooting.',
    'voices/replicate',
    quiet,
  );
  assert.equal(consent.status, 400);
  assert.equal(consent.code, 'VOICE_CONSENT_MISMATCH');

  const mismatch = mapUpstreamHttpStatus(400, 'Voice mismatch detected.', 'voices/replicate', quiet);
  assert.equal(mismatch.code, 'VOICE_SPEAKER_MISMATCH');

  const synthetic = mapUpstreamHttpStatus(
    400,
    'Audio appears to contain synthetic speech or AI provenance watermarks.',
    'voices/replicate',
    quiet,
  );
  assert.equal(synthetic.code, 'VOICE_AUDIO_REJECTED');

  // Same wording from another endpoint stays generic.
  assert.equal(mapUpstreamHttpStatus(400, 'Consent flow failed.', 'gemini', quiet).code, 'UPSTREAM_BAD_REQUEST');
});

test('voice design prompts blocked by safety get a specific code', () => {
  const r = mapUpstreamHttpStatus(400, 'Voice prompt was blocked by safety policies.', 'voices/design', () => undefined);
  assert.equal(r.status, 400);
  assert.equal(r.code, 'VOICE_PROMPT_BLOCKED');
});
