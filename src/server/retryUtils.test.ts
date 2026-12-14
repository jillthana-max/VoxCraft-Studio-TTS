import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRetryDelayMs,
  formatRateLimitMessage,
  isHardZeroQuotaError,
  isRateLimitError,
  withRateLimitRetry,
} from './retryUtils';

test('isRateLimitError detects 429 and RESOURCE_EXHAUSTED errors', () => {
  assert.equal(isRateLimitError(new Error('429 RESOURCE_EXHAUSTED: quota exceeded')), true);
  assert.equal(isRateLimitError(new Error('404 NOT_FOUND')), false);
});

test('computeRetryDelayMs parses Gemini retry hints and bounds them safely', () => {
  assert.equal(
    computeRetryDelayMs(new Error('Please retry in 3.2s.'), 0),
    3500,
  );
  assert.equal(
    computeRetryDelayMs(new Error('{"retryDelay":"25s"}'), 0),
    8000,
  );
  assert.equal(computeRetryDelayMs(new Error('RESOURCE_EXHAUSTED'), 0), 2000);
  assert.equal(computeRetryDelayMs(new Error('RESOURCE_EXHAUSTED'), 1), 4500);
});

test('withRateLimitRetry retries transient 429 errors and resolves when subsequent call succeeds', async () => {
  let calls = 0;
  const delays: number[] = [];

  const result = await withRateLimitRetry(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new Error('429 RESOURCE_EXHAUSTED: Please retry in 1.5s');
      }
      return 'ok-audio';
    },
    {
      maxRetries: 2,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );

  assert.equal(result, 'ok-audio');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1800, 1800]);
});

test('withRateLimitRetry skips useless retries on hard limit: 0 errors and non-429 errors', async () => {
  let zeroCalls = 0;
  await assert.rejects(() =>
    withRateLimitRetry(
      async () => {
        zeroCalls += 1;
        throw new Error('429 RESOURCE_EXHAUSTED: free_tier_requests, limit: 0');
      },
      { maxRetries: 2, sleep: async () => {} },
    ),
  );
  assert.equal(zeroCalls, 1);
  assert.equal(isHardZeroQuotaError(new Error('limit: 0')), true);

  let err400Calls = 0;
  await assert.rejects(() =>
    withRateLimitRetry(
      async () => {
        err400Calls += 1;
        throw new Error('400 INVALID_ARGUMENT');
      },
      { maxRetries: 2, sleep: async () => {} },
    ),
  );
  assert.equal(err400Calls, 1);
});

test('formatRateLimitMessage distinguishes free-tier / zero quota from transient RPM limits', () => {
  const freeTierMsg = formatRateLimitMessage('RESOURCE_EXHAUSTED free_tier_requests limit: 0');
  assert.ok(freeTierMsg.includes('Settings > Secrets'));

  const rpmMsg = formatRateLimitMessage('429 RESOURCE_EXHAUSTED Please retry in 4.1s');
  assert.ok(rpmMsg.includes('auto-retry'));
  assert.ok(rpmMsg.includes('~5s'));
});
