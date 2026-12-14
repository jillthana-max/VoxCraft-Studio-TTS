import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_RETENTION_DAYS,
  BOT_RETENTION_MS,
  applyBotUsageToLedger,
  buildBotDownloadFilename,
  buildBotRecordTitle,
  createEmptyBotUsageLedger,
  getBangkokDayKey,
  getDaysRemainingBeforePurge,
  isBotRecordExpired,
  isSafeBotRecordId,
  normalizeBotUsageLedger,
} from './botArchiveUtils.ts';

test('isSafeBotRecordId allows clean IDs and blocks path traversal / injection', () => {
  assert.equal(isSafeBotRecordId('bot_1797180000_ab12cd34'), true);
  assert.equal(isSafeBotRecordId('rec-123456'), true);
  assert.equal(isSafeBotRecordId('../secret'), false);
  assert.equal(isSafeBotRecordId('bot/evil'), false);
  assert.equal(isSafeBotRecordId('bot with space'), false);
  assert.equal(isSafeBotRecordId('ab'), false);
  assert.equal(isSafeBotRecordId(''), false);
  assert.equal(isSafeBotRecordId(null), false);
});

test('30-day retention expiry boundary and days remaining calculation', () => {
  const now = Date.UTC(2026, 11, 31, 12, 0, 0);
  const twentyNineDaysAgo = now - 29 * 24 * 60 * 60 * 1000;
  const exactThirtyDaysAgo = now - BOT_RETENTION_MS;
  const thirtyOneDaysAgo = now - 31 * 24 * 60 * 60 * 1000;

  assert.equal(isBotRecordExpired(twentyNineDaysAgo, now), false);
  assert.equal(getDaysRemainingBeforePurge(twentyNineDaysAgo, now), 1);

  assert.equal(isBotRecordExpired(exactThirtyDaysAgo, now), true);
  assert.equal(getDaysRemainingBeforePurge(exactThirtyDaysAgo, now), 0);

  assert.equal(isBotRecordExpired(thirtyOneDaysAgo, now), true);
  assert.equal(getDaysRemainingBeforePurge(thirtyOneDaysAgo, now), 0);

  assert.equal(getDaysRemainingBeforePurge(now, now), BOT_RETENTION_DAYS);
});

test('applyBotUsageToLedger accumulates costs and rolls over monthly totals cleanly', () => {
  const novTime = Date.UTC(2026, 10, 15, 10, 0, 0);
  const decTime = Date.UTC(2026, 11, 2, 10, 0, 0);

  let ledger = createEmptyBotUsageLedger(novTime);
  assert.equal(ledger.monthKey, '2026-11');

  ledger = applyBotUsageToLedger(
    ledger,
    {
      model: 'gemini-3.8-flash-tts',
      action: 'generate',
      inputTokens: 100,
      outputTokens: 500,
      estimatedCostUsd: 0.005,
      estimatedCostThb: 0.175,
      timestamp: novTime,
    },
    'mcp',
    'speak',
    novTime,
  );

  assert.equal(ledger.monthCalls, 1);
  assert.equal(ledger.totalCalls, 1);
  assert.equal(ledger.speakCalls, 1);
  assert.equal(ledger.directCalls, 0);
  assert.equal(ledger.lastCallSource, 'mcp');
  assert.ok(Math.abs(ledger.monthCostThb - 0.175) < 1e-9);

  // Next month rolls over month totals while keeping cumulative all-time total
  ledger = applyBotUsageToLedger(
    ledger,
    {
      model: 'gemini-4-hydrogen',
      action: 'direct',
      inputTokens: 50,
      outputTokens: 120,
      estimatedCostUsd: 0.001,
      estimatedCostThb: 0.035,
      timestamp: decTime,
    },
    'api',
    'direct',
    decTime,
  );

  assert.equal(ledger.monthKey, '2026-12');
  assert.equal(ledger.monthCalls, 1);
  assert.ok(Math.abs(ledger.monthCostThb - 0.035) < 1e-9);
  assert.equal(ledger.totalCalls, 2);
  assert.equal(ledger.speakCalls, 1);
  assert.equal(ledger.directCalls, 1);
  assert.ok(Math.abs(ledger.totalCostThb - 0.21) < 1e-9);
});

test('normalizeBotUsageLedger sanitizes missing or stale month payloads', () => {
  const decTime = Date.UTC(2026, 11, 5, 0, 0, 0);
  const normalized = normalizeBotUsageLedger(
    {
      monthKey: '2026-10',
      monthCalls: 10,
      monthCostThb: 50,
      totalCalls: 25,
      totalCostThb: 120,
    },
    decTime,
  );
  assert.equal(normalized.monthKey, '2026-12');
  assert.equal(normalized.monthCalls, 0);
  assert.equal(normalized.monthCostThb, 0);
  assert.equal(normalized.totalCalls, 25);
  assert.equal(normalized.totalCostThb, 120);
});

test('buildBotRecordTitle and buildBotDownloadFilename produce clean safe strings', () => {
  const title = buildBotRecordTitle('  <breath> สวัสดีครับ   นี่คือทดสอบจากบอท  ', 'Kore');
  assert.equal(title, 'สวัสดีครับ นี่คือทดสอบจากบอท');

  const filename = buildBotDownloadFilename({
    id: 'bot_1797180000_abcd1234',
    voiceUsed: 'voice_my/custom!1',
    format: 'mp3',
  });
  assert.equal(filename, 'voxcraft-bot-voice_my-custom-1-0_abcd1234.mp3');
});

test('getBangkokDayKey uses Thai time (UTC+7)', () => {
  assert.equal(getBangkokDayKey(Date.UTC(2026, 11, 13, 16, 59)), '2026-12-13');
  assert.equal(getBangkokDayKey(Date.UTC(2026, 11, 13, 17, 0)), '2026-12-14');
});

test('ledger counts speech, direct and cost per day', () => {
  const now = Date.UTC(2026, 11, 14, 3, 0);
  const usage = { model: 'm', action: 'generate' as const, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.01, estimatedCostThb: 0.5, timestamp: now };
  let l = applyBotUsageToLedger(createEmptyBotUsageLedger(now), usage, 'mcp', 'speak', now);
  l = applyBotUsageToLedger(l, usage, 'mcp', 'direct', now);
  assert.equal(l.dayKey, '2026-12-14');
  assert.equal(l.daySpeakCalls, 1);
  assert.equal(l.dayDirectCalls, 1);
  assert.equal(l.dayCostThb, 1);
});

test('daily counters reset on a new Thai day but monthly totals stay', () => {
  const day1 = Date.UTC(2026, 11, 14, 3, 0);
  const day2 = Date.UTC(2026, 11, 15, 3, 0);
  const usage = { model: 'm', action: 'generate' as const, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.01, estimatedCostThb: 0.5, timestamp: day1 };
  const l = applyBotUsageToLedger(createEmptyBotUsageLedger(day1), usage, 'api', 'speak', day1);
  const next = normalizeBotUsageLedger(l, day2);
  assert.equal(next.dayKey, '2026-12-15');
  assert.equal(next.daySpeakCalls, 0);
  assert.equal(next.dayCostThb, 0);
  assert.equal(next.monthCostThb, 0.5);
});

test('toFirestoreBotRecord adds an expiresAt Date matching expiresAtMs (for Firestore TTL)', async () => {
  const { toFirestoreBotRecord } = await import('./botArchiveUtils.ts');
  const rec = { id: 'bot_1', createdAtMs: 1000, expiresAtMs: 1000 + BOT_RETENTION_MS } as never;
  const doc = toFirestoreBotRecord(rec);
  assert.ok(doc.expiresAt instanceof Date);
  assert.equal((doc.expiresAt as Date).getTime(), 1000 + BOT_RETENTION_MS);
  assert.equal(doc.id, 'bot_1');
});
