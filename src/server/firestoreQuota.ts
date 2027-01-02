/**
 * Firestore free daily quota: recognise the error and say when it resets.
 * Without this, every route that reads Firestore answers a bare 500 until the reset.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const pacificHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  hour: 'numeric',
  hourCycle: 'h23',
});
const thaiTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok',
  hour: '2-digit',
  minute: '2-digit',
});

export function isFirestoreDailyQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /RESOURCE_EXHAUSTED/.test(msg) && /free daily .* units per project/i.test(msg);
}

/** Google resets the free quota at midnight Pacific: 08:00 UTC in winter, 07:00 UTC in US summer time. */
export function nextPacificMidnightMs(nowMs: number): number {
  const utcDay = Math.floor(nowMs / DAY_MS) * DAY_MS;
  for (const day of [0, 1]) {
    for (const hour of [7, 8]) {
      const at = utcDay + day * DAY_MS + hour * HOUR_MS;
      if (at > nowMs && Number(pacificHour.format(at)) === 0) return at;
    }
  }
  return nowMs + DAY_MS;
}

export function firestoreDailyQuotaInfo(nowMs = Date.now()) {
  const resetMs = nextPacificMidnightMs(nowMs);
  const time = thaiTime.format(resetMs);
  return {
    status: 503,
    code: 'DATABASE_DAILY_QUOTA',
    retryAfterSec: Math.max(1, Math.ceil((resetMs - nowMs) / 1000)),
    message:
      `โควตาฐานข้อมูลฟรีของวันนี้หมดแล้ว ใช้ได้อีกครั้งราว ${time} น. เวลาไทย ` +
      `(Daily database quota used up. Resets around ${time} Thai time; do not retry before then.)`,
  };
}
