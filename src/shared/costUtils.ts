import type { CostLedger, GeminiTtsModelId, UsageCostSummary } from './types.ts';

export const DEFAULT_USD_TO_THB = 34.5;

export interface ModelRatePerMillion {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
}

/**
 * Paid-tier standard Gemini API token rates (USD per 1M tokens).
 * TTS models bill text input tokens and audio output tokens (~32 tokens/sec fallback).
 */
export const MODEL_PRICING_PER_1M: Record<string, ModelRatePerMillion> = {
  // Doubled by Google from 2027-01-01 (Flash $0.5/$9 -> $1/$18, Flash-Lite $0.5/$6 -> $1/$12).
  'gemini-3.8-flash-tts': { inputUsdPer1M: 1.0, outputUsdPer1M: 18.0 },
  'gemini-3.8-flash-lite-tts': { inputUsdPer1M: 1.0, outputUsdPer1M: 12.0 },
  'gemini-2.5-flash-preview-tts': { inputUsdPer1M: 0.5, outputUsdPer1M: 10.0 },
  'gemini-2.5-pro-preview-tts': { inputUsdPer1M: 1.0, outputUsdPer1M: 20.0 },
  'gemini-4-hydrogen': { inputUsdPer1M: 0.5, outputUsdPer1M: 3.0 },
  'gemini-3.5-transcribe': { inputUsdPer1M: 0.5, outputUsdPer1M: 1.5 },
};

export function getModelRate(model: string): ModelRatePerMillion {
  return (
    MODEL_PRICING_PER_1M[model] ?? {
      inputUsdPer1M: 1.0,
      outputUsdPer1M: 18.0,
    }
  );
}

export function estimateUsageCost(params: {
  model: GeminiTtsModelId | string;
  action: UsageCostSummary['action'];
  inputTokens?: number;
  outputTokens?: number;
  fallbackTextLength?: number;
  fallbackDurationSec?: number;
  cached?: boolean;
  usdToThb?: number;
}): UsageCostSummary {
  const rate = getModelRate(params.model);
  const fx = params.usdToThb ?? DEFAULT_USD_TO_THB;

  if (params.cached) {
    return {
      model: params.model,
      action: params.action,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      estimatedCostThb: 0,
      cached: true,
      estimatedFromFallback: false,
      timestamp: Date.now(),
    };
  }

  const hasExactInput = typeof params.inputTokens === 'number' && params.inputTokens > 0;
  const hasExactOutput = typeof params.outputTokens === 'number' && params.outputTokens > 0;

  const inputTokens = hasExactInput
    ? Math.round(params.inputTokens!)
    : Math.max(1, Math.ceil((params.fallbackTextLength ?? 0) / 3));

  const outputTokens = hasExactOutput
    ? Math.round(params.outputTokens!)
    : Math.max(1, Math.ceil((params.fallbackDurationSec ?? 0) * 32));

  const estimatedCostUsd =
    (inputTokens / 1_000_000) * rate.inputUsdPer1M +
    (outputTokens / 1_000_000) * rate.outputUsdPer1M;
  const estimatedCostThb = estimatedCostUsd * fx;

  return {
    model: params.model,
    action: params.action,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
    estimatedCostThb,
    cached: false,
    estimatedFromFallback: !(hasExactInput && hasExactOutput),
    timestamp: Date.now(),
  };
}

export function getCurrentMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function createEmptyCostLedger(monthKey = getCurrentMonthKey()): CostLedger {
  return {
    totalCostUsd: 0,
    totalCostThb: 0,
    totalCalls: 0,
    cachedPreviewHits: 0,
    monthKey,
    monthCostUsd: 0,
    monthCostThb: 0,
    monthCalls: 0,
    lastCall: null,
  };
}

export function normalizeCostLedger(
  partial?: Partial<CostLedger> | null,
  currentMonthKey = getCurrentMonthKey(),
): CostLedger {
  const base = createEmptyCostLedger(currentMonthKey);
  if (!partial) return base;

  const isSameMonth = partial.monthKey === currentMonthKey;
  return {
    totalCostUsd: Math.max(0, Number(partial.totalCostUsd) || 0),
    totalCostThb: Math.max(0, Number(partial.totalCostThb) || 0),
    totalCalls: Math.max(0, Math.round(Number(partial.totalCalls) || 0)),
    cachedPreviewHits: Math.max(0, Math.round(Number(partial.cachedPreviewHits) || 0)),
    monthKey: currentMonthKey,
    monthCostUsd: isSameMonth ? Math.max(0, Number(partial.monthCostUsd) || 0) : 0,
    monthCostThb: isSameMonth ? Math.max(0, Number(partial.monthCostThb) || 0) : 0,
    monthCalls: isSameMonth ? Math.max(0, Math.round(Number(partial.monthCalls) || 0)) : 0,
    lastCall: partial.lastCall ?? null,
  };
}

export function applyUsageToCostLedger(
  prev: CostLedger,
  usage: UsageCostSummary,
  currentMonthKey = getCurrentMonthKey(),
): CostLedger {
  const normalized = normalizeCostLedger(prev, currentMonthKey);
  const billedUsd = usage.cached ? 0 : Math.max(0, usage.estimatedCostUsd);
  const billedThb = usage.cached ? 0 : Math.max(0, usage.estimatedCostThb);
  const addCall = usage.cached ? 0 : 1;

  return {
    totalCostUsd: normalized.totalCostUsd + billedUsd,
    totalCostThb: normalized.totalCostThb + billedThb,
    totalCalls: normalized.totalCalls + addCall,
    cachedPreviewHits: normalized.cachedPreviewHits + (usage.cached ? 1 : 0),
    monthKey: currentMonthKey,
    monthCostUsd: normalized.monthCostUsd + billedUsd,
    monthCostThb: normalized.monthCostThb + billedThb,
    monthCalls: normalized.monthCalls + addCall,
    lastCall: usage,
  };
}

export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

export function formatThb(thb: number): string {
  if (!Number.isFinite(thb) || thb <= 0) return '฿0.00';
  if (thb < 0.01) return '<฿0.01';
  return `~฿${thb.toFixed(2)}`;
}
