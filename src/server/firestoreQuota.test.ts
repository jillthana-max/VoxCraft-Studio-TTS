import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  firestoreDailyQuotaInfo,
  isFirestoreDailyQuotaError,
  nextPacificMidnightMs,
} from './firestoreQuota.ts';
import { asyncRoute, expressErrorHandler } from './processGuards.ts';
import { mapUpstreamError } from './upstreamErrors.ts';
import { handleMcpJsonRpc, type McpToolHandlers } from './botMcp.ts';

const quotaError = () =>
  Object.assign(
    new Error(
      "8 RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'Free daily read units per project (free tier database)'",
    ),
    { code: 8 },
  );

function respond(err: unknown, path: string) {
  const out = { status: 0, body: undefined as any, headers: {} as Record<string, string> };
  const res = {
    headersSent: false,
    setHeader(k: string, v: string) {
      out.headers[k] = v;
    },
    status(code: number) {
      out.status = code;
      return this;
    },
    json(body: unknown) {
      out.body = body;
      return this;
    },
  };
  const orig = console.error;
  console.error = () => {};
  try {
    expressErrorHandler(err, { path } as never, res as never, () => {});
  } finally {
    console.error = orig;
  }
  return out;
}

test('detects only the Firestore free daily quota error', () => {
  assert.equal(isFirestoreDailyQuotaError(quotaError()), true);
  assert.equal(isFirestoreDailyQuotaError(new Error('429 RESOURCE_EXHAUSTED: Gemini quota exceeded per day')), false);
  assert.equal(isFirestoreDailyQuotaError(Object.assign(new Error('8 RESOURCE_EXHAUSTED: too many requests'), { code: 8 })), false);
  assert.equal(isFirestoreDailyQuotaError(null), false);
});

test('quota resets at midnight Pacific: 15:00 Thai in winter, 14:00 in US summer time', () => {
  assert.equal(nextPacificMidnightMs(Date.parse('2027-01-02T13:56:00Z')), Date.parse('2027-01-03T08:00:00Z'));
  assert.equal(nextPacificMidnightMs(Date.parse('2027-01-03T07:59:00Z')), Date.parse('2027-01-03T08:00:00Z'));
  assert.equal(nextPacificMidnightMs(Date.parse('2027-01-03T08:00:00Z')), Date.parse('2027-01-04T08:00:00Z'));
  assert.equal(nextPacificMidnightMs(Date.parse('2027-07-02T13:56:00Z')), Date.parse('2027-07-03T07:00:00Z'));
  assert.match(firestoreDailyQuotaInfo(Date.parse('2027-01-02T13:56:00Z')).message, /15:00/);
  assert.match(firestoreDailyQuotaInfo(Date.parse('2027-07-02T13:56:00Z')).message, /14:00/);
  assert.equal(firestoreDailyQuotaInfo(Date.parse('2027-01-03T07:59:00Z')).retryAfterSec, 60);
});

test('API routes answer 503 with Retry-After when the daily quota is used up', () => {
  const out = respond(quotaError(), '/api/credits');
  assert.equal(out.status, 503);
  assert.equal(out.body.code, 'DATABASE_DAILY_QUOTA');
  assert.ok(Number(out.headers['Retry-After']) > 0);
  assert.doesNotMatch(out.body.error, /RESOURCE_EXHAUSTED/);
});

test('/mcp answers the same error as JSON-RPC', () => {
  const out = respond(quotaError(), '/mcp');
  assert.equal(out.status, 503);
  assert.equal(out.body.jsonrpc, '2.0');
  assert.equal(out.body.id, null);
  assert.equal(out.body.error.data.code, 'DATABASE_DAILY_QUOTA');
});

test('a Firestore quota error is not reported as a Gemini rate limit', () => {
  const mapped = mapUpstreamError(quotaError(), () => {});
  assert.equal(mapped.status, 503);
  assert.equal(mapped.code, 'DATABASE_DAILY_QUOTA');
});

test('MCP tool failures show the friendly quota message', async () => {
  const handlers = {
    listRecentSpeech: async () => {
      throw quotaError();
    },
  } as unknown as McpToolHandlers;
  const r = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_recent_speech', arguments: {} } },
    handlers,
  );
  const text = (r.body as any).result.content[0].text as string;
  assert.match(text, /DATABASE_DAILY_QUOTA/);
  assert.doesNotMatch(text, /RESOURCE_EXHAUSTED/);
});

test('asyncRoute forwards a rejected auth gate instead of leaving the request hanging', async () => {
  const err = quotaError();
  const got = await new Promise((resolve) =>
    asyncRoute(async () => {
      throw err;
    })({} as never, {} as never, resolve as never),
  );
  assert.equal(got, err);
  // The gate itself lives in server.ts, which cannot be imported without starting the server.
  const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
  assert.match(server, /app\.use\('\/api', asyncRoute\(async \(req, res, next\)/);
  assert.match(server, /if \(isFirestoreDailyQuotaError\(err\)\) throw err;/);
});

test('every filtered or sorted bot archive query has an index (Enterprise edition creates none)', () => {
  const { indexes } = JSON.parse(readFileSync(new URL('../../firestore.indexes.json', import.meta.url), 'utf8'));
  const have = indexes
    .filter((i: any) => i.collectionGroup === 'records')
    .map((i: any) => i.fields.map((f: any) => `${f.fieldPath} ${f.order}`).join(', '));
  for (const want of [
    'ownerUid ASCENDING, createdAtMs DESCENDING',
    'requestHash ASCENDING',
    'expiresAtMs ASCENDING',
    'createdAtMs DESCENDING',
  ]) {
    assert.ok(have.includes(want), `missing index: ${want}`);
  }
});
