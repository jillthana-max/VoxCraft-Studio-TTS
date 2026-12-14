export function isRateLimitError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  return (
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  );
}

/**
 * Extracts a bounded retry delay (in ms) from Gemini 429 error payloads when present,
 * falling back to exponential backoff (attempt 0 -> 2000ms, attempt 1 -> 4500ms).
 */
export function computeRetryDelayMs(err: unknown, attempt: number): number {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const secMatch =
    raw.match(/retry\s+in\s+([\d.]+)\s*s/i) ??
    raw.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);

  if (secMatch) {
    const parsedMs = Math.ceil(Number(secMatch[1]) * 1000) + 300;
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.min(Math.max(parsedMs, 1200), 8000);
    }
  }

  return attempt === 0 ? 2000 : 4500;
}

export function isHardZeroQuotaError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return /limit:\s*0\b/i.test(raw);
}

export function formatRateLimitMessage(rawError: string): string {
  const retryMatch =
    rawError.match(/retry\s+in\s+([\d.]+)\s*s/i) ??
    rawError.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
  const retryHint = retryMatch ? ` (retry in ~${Math.ceil(Number(retryMatch[1]))}s)` : '';

  if (/free_tier/i.test(rawError) || /limit:\s*0\b/i.test(rawError)) {
    return `Gemini API quota limit reached on the currently attached key${retryHint}. Please verify your billing-enabled API key is selected in Settings > Secrets.`;
  }

  return `Gemini API rate limit reached even after auto-retry${retryHint}. Please wait a moment and try again.`;
}

export async function withRateLimitRetry<T>(
  operation: () => Promise<T>,
  options?: {
    maxRetries?: number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 2;
  const sleepFn =
    options?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      if (attempt >= maxRetries || !isRateLimitError(err) || isHardZeroQuotaError(err)) {
        throw err;
      }
      const delayMs = computeRetryDelayMs(err, attempt);
      attempt += 1;
      await sleepFn(delayMs);
    }
  }
}
