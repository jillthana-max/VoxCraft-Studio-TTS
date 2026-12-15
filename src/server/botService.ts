/**
 * Bot request flow shared by REST (/api/bot/speak) and MCP (/mcp):
 * 1. identical earlier result still stored → return it (no Gemini call, no charge)
 * 2. otherwise check daily / monthly caps
 * 3. identical requests running right now share one Gemini call
 * 4. generate, archive, return
 * `forceNew` skips step 1 (and 3) to get a new take.
 */
import type { UsageCostSummary } from '../shared/types.ts';
import type { BotUsageLedger } from './botArchiveUtils.ts';
import {
  buildDirectFingerprint,
  buildSpeakFingerprint,
  checkBotLimits,
  createInFlightDeduper,
  type BotLimitCode,
  type BotLimits,
} from './botGuard.ts';
import type { BotSpeakInput } from './botMcp.ts';

export interface GeneratedSpeech {
  buffer: Buffer;
  mimeType: string;
  format: 'mp3' | 'wav';
  durationSec: number;
  modelUsed: string;
  voiceUsed: string;
  usage: UsageCostSummary;
}

export interface DirectInput {
  text: string;
  language: string;
  mode: 'segments' | 'dual';
  ultraHuman: boolean;
  forceNew: boolean;
}

export interface DirectResult {
  directorNotes: string;
  segments: Array<{
    speaker: 'A' | 'B';
    text: string;
    emotion: string;
    customStyle: string;
    speed: number;
    pauseAfterMs: number;
  }>;
  usage: UsageCostSummary;
}

export interface BotServiceDeps {
  limits: BotLimits;
  synthesize: (input: BotSpeakInput) => Promise<GeneratedSpeech>;
  direct: (input: Omit<DirectInput, 'forceNew'>) => Promise<DirectResult>;
  findReusableSpeech: (
    hash: string,
  ) => Promise<{ archiveId: string; buffer: Buffer; speech: Omit<GeneratedSpeech, 'buffer'> } | null>;
  /** Stores the audio and charges the usage ledger; returns the archive id ('' when archiving failed). */
  archiveSpeech: (args: { hash: string; input: BotSpeakInput; speech: GeneratedSpeech; source: 'mcp' | 'api' }) => Promise<string>;
  findCachedDirect: (hash: string) => Promise<DirectResult | null>;
  /** Caches the result and charges the usage ledger. */
  saveDirect: (args: { hash: string; result: DirectResult; source: 'mcp' | 'api' }) => Promise<void>;
  /** Ledger normalized to the current day / month. */
  getLedger: () => Promise<BotUsageLedger>;
  /** Records fresh Gemini usage into the admin daily stats (best-effort, no credits charged). */
  recordUsage?: (args: {
    feature: 'speak' | 'direct';
    model: string;
    costThb: number;
    source: 'mcp' | 'api';
  }) => Promise<void>;
}

export class BotLimitError extends Error {
  constructor(
    readonly code: BotLimitCode,
    message: string,
  ) {
    super(message);
    this.name = 'BotLimitError';
  }
}

export interface SpeakResult extends GeneratedSpeech {
  archiveId: string;
  reused: boolean;
}

export interface DirectServiceResult extends DirectResult {
  reused: boolean;
}

function freeUsage(usage: UsageCostSummary): UsageCostSummary {
  return { ...usage, estimatedCostUsd: 0, estimatedCostThb: 0, cached: true, timestamp: Date.now() };
}

export function createBotService(deps: BotServiceDeps) {
  const speakInFlight = createInFlightDeduper<SpeakResult>();
  const directInFlight = createInFlightDeduper<DirectResult>();

  async function enforce(kind: 'speak' | 'direct') {
    const check = checkBotLimits(await deps.getLedger(), deps.limits, kind);
    if (!check.allowed) throw new BotLimitError(check.code, check.message);
  }

  return {
    async speak(input: BotSpeakInput, source: 'mcp' | 'api'): Promise<SpeakResult> {
      const hash = buildSpeakFingerprint(input);

      if (!input.forceNew) {
        const hit = await deps.findReusableSpeech(hash);
        if (hit) {
          return { ...hit.speech, buffer: hit.buffer, archiveId: hit.archiveId, reused: true, usage: freeUsage(hit.speech.usage) };
        }
      }

      await enforce('speak');

      const key = input.forceNew ? `${hash}:${Date.now()}:${Math.random()}` : hash;
      const { value, shared } = await speakInFlight.run(key, async () => {
        const speech = await deps.synthesize(input);
        const archiveId = await deps.archiveSpeech({ hash, input, speech, source });
        try {
          await deps.recordUsage?.({
            feature: 'speak',
            model: speech.modelUsed,
            costThb: Number(speech.usage?.estimatedCostThb) || 0,
            source,
          });
        } catch {
          // stats recording must never block bot speech delivery
        }
        return { ...speech, archiveId, reused: false };
      });
      return shared ? { ...value, reused: true, usage: freeUsage(value.usage) } : value;
    },

    async direct(input: DirectInput, source: 'mcp' | 'api'): Promise<DirectServiceResult> {
      const { forceNew, ...request } = input;
      const hash = buildDirectFingerprint(request);

      if (!forceNew) {
        const hit = await deps.findCachedDirect(hash);
        if (hit) return { ...hit, reused: true, usage: freeUsage(hit.usage) };
      }

      await enforce('direct');

      const key = forceNew ? `${hash}:${Date.now()}:${Math.random()}` : hash;
      const { value, shared } = await directInFlight.run(key, async () => {
        const result = await deps.direct(request);
        await deps.saveDirect({ hash, result, source });
        try {
          await deps.recordUsage?.({
            feature: 'direct',
            model: result.usage?.model || 'gemini-2.5-flash',
            costThb: Number(result.usage?.estimatedCostThb) || 0,
            source,
          });
        } catch {
          // stats recording must never block bot directing
        }
        return result;
      });
      return shared ? { ...value, reused: true, usage: freeUsage(value.usage) } : { ...value, reused: false };
    },
  };
}
