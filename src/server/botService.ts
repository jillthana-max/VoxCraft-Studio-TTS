/**
 * Bot request flow shared by REST (/api/bot/speak) and MCP (/mcp):
 * 1. identical earlier result still stored → return it (no Gemini call, no charge)
 * 2. otherwise check daily / monthly caps
 * 3. identical requests running right now share one Gemini call
 * 4. generate, archive, return
 * `forceNew` skips step 1 (and 3) to get a new take.
 */
import {
  ALL_NATURAL_VOICE_TAGS,
  hasNaturalVoiceTags,
  stripDisallowedVocalTags,
  type NaturalVoiceTag,
} from '../shared/pauseTags.ts';
import type { UsageCostSummary } from '../shared/types.ts';
import type { BillingActor } from './billing.ts';
import type { BotUsageLedger } from './botArchiveUtils.ts';
import {
  buildDirectFingerprint,
  buildSpeakFingerprint,
  checkBotLimits,
  createInFlightDeduper,
  type BotLimitCode,
  type BotLimits,
} from './botGuard.ts';
import type { BotSpeakInput, NaturalVoiceStatus } from './botMcp.ts';
import { NATURALIZE_MAX_SEGMENTS, resolveNaturalVoiceTags } from './naturalVoice.ts';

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
  segments: string[];
  language: string;
  forceNew: boolean;
  naturalVoiceTags?: NaturalVoiceTag[];
}

export interface DirectResult {
  text: string;
  segments: string[];
  unchanged: number;
  usage: UsageCostSummary;
}

export interface BotRequestContext {
  /** Owner UID (or virtual on-behalf-of UID) for dedup and archive isolation. */
  scopeUid?: string;
  /** ID of the API key that initiated the request, if any. */
  apiKeyId?: string;
  /** Per-API-key default allowed vocal tags (applied when the request omits naturalVoiceTags). */
  defaultNaturalVoiceTags?: readonly NaturalVoiceTag[];
  /** Billing actor passed to synthesize/direct for single-path charging via withCharge. */
  payer?: BillingActor;
  /** Runs BEFORE cache lookup to ensure voice ownership cannot be bypassed via dedup cache. */
  checkVoice?: () => Promise<void>;
}

export interface BotServiceDeps {
  limits: BotLimits;
  synthesize: (input: BotSpeakInput, payer?: BillingActor) => Promise<GeneratedSpeech>;
  direct: (input: Omit<DirectInput, 'forceNew'>, payer?: BillingActor) => Promise<DirectResult>;
  findReusableSpeech: (
    hash: string,
    ownerUid?: string,
  ) => Promise<{ archiveId: string; buffer: Buffer; speech: Omit<GeneratedSpeech, 'buffer'> } | null>;
  /** Stores the audio and charges the usage ledger; returns the archive id ('' when archiving failed). */
  archiveSpeech: (args: {
    hash: string;
    input: BotSpeakInput;
    speech: GeneratedSpeech;
    source: 'mcp' | 'api';
    ownerUid?: string;
    apiKeyId?: string;
  }) => Promise<string>;
  findCachedDirect: (hash: string) => Promise<DirectResult | null>;
  /** Caches the result and charges the usage ledger. */
  saveDirect: (args: { hash: string; result: DirectResult; source: 'mcp' | 'api' }) => Promise<void>;
  /** Ledger normalized to the current day / month. */
  getLedger: () => Promise<BotUsageLedger>;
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
  naturalVoice: NaturalVoiceStatus;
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

  function normalizeContext(ctxOrPayer?: BotRequestContext | BillingActor): BotRequestContext | undefined {
    if (!ctxOrPayer) return undefined;
    if ('uid' in ctxOrPayer && 'role' in ctxOrPayer && 'actor' in ctxOrPayer) {
      return { payer: ctxOrPayer };
    }
    return ctxOrPayer;
  }

  async function runDirect(
    input: DirectInput,
    source: 'mcp' | 'api',
    ctx?: BotRequestContext,
  ): Promise<DirectServiceResult> {
    const { forceNew, ...rawRequest } = input;
    const { tags: resolvedTags } = resolveNaturalVoiceTags(rawRequest.naturalVoiceTags, ctx?.defaultNaturalVoiceTags);
    const request: Omit<DirectInput, 'forceNew'> = { ...rawRequest, naturalVoiceTags: resolvedTags };
    const hash = buildDirectFingerprint(request, ctx?.scopeUid);

    if (!forceNew) {
      const hit = await deps.findCachedDirect(hash);
      if (hit) return { ...hit, reused: true, usage: freeUsage(hit.usage) };
    }

    await enforce('direct');

    const key = forceNew ? `${hash}:${Date.now()}:${Math.random()}` : hash;
    const { value, shared } = await directInFlight.run(key, async () => {
      const result = await deps.direct(request, ctx?.payer);
      await deps.saveDirect({ hash, result, source });
      return result;
    });
    return shared ? { ...value, reused: true, usage: freeUsage(value.usage) } : { ...value, reused: false };
  }

  return {
    async speak(
      input: BotSpeakInput,
      source: 'mcp' | 'api',
      ctxOrPayer?: BotRequestContext | BillingActor,
    ): Promise<SpeakResult> {
      const ctx = normalizeContext(ctxOrPayer);
      // Check voice access BEFORE cache lookup so custom voices cannot be accessed via dedup cache
      if (ctx?.checkVoice) await ctx.checkVoice();

      const { tags: allowedTags, source: tagsSource } = resolveNaturalVoiceTags(
        input.naturalVoiceTags,
        ctx?.defaultNaturalVoiceTags,
      );

      let finalText = input.text;
      let naturalVoice: NaturalVoiceStatus;

      if (input.naturalVoice === false) {
        if (allowedTags.length < ALL_NATURAL_VOICE_TAGS.length) {
          finalText = stripDisallowedVocalTags(input.text, allowedTags);
        }
        naturalVoice = { applied: false, skippedReason: 'disabled', tags: allowedTags, tagsSource };
      } else if (hasNaturalVoiceTags(input.text)) {
        finalText = stripDisallowedVocalTags(input.text, allowedTags);
        naturalVoice = { applied: false, skippedReason: 'already_tagged', tags: allowedTags, tagsSource };
      } else {
        const origSegments =
          input.segments && input.segments.length > 0 && input.segments.length <= NATURALIZE_MAX_SEGMENTS
            ? input.segments
            : [input.text];
        try {
          const directed = await runDirect(
            { segments: origSegments, language: input.language, naturalVoiceTags: allowedTags, forceNew: false },
            source,
            ctx,
          );
          const sanitizedText = stripDisallowedVocalTags(directed.text, allowedTags);
          if (
            sanitizedText.trim() &&
            directed.segments.length === origSegments.length &&
            sanitizedText !== input.text
          ) {
            finalText = sanitizedText;
            naturalVoice = { applied: true, tags: allowedTags, tagsSource };
          } else {
            naturalVoice = { applied: false, skippedReason: 'unchanged', tags: allowedTags, tagsSource };
          }
        } catch {
          // Director failure must not fail speech synthesis (withCharge already refunded if charged)
          finalText = stripDisallowedVocalTags(input.text, allowedTags);
          naturalVoice = { applied: false, skippedReason: 'failed', tags: allowedTags, tagsSource };
        }
      }

      const finalInput: BotSpeakInput = finalText === input.text ? input : { ...input, text: finalText };
      const hash = buildSpeakFingerprint(finalInput, ctx?.scopeUid);

      if (!finalInput.forceNew) {
        const hit = await deps.findReusableSpeech(hash, ctx?.scopeUid);
        if (hit) {
          return {
            ...hit.speech,
            buffer: hit.buffer,
            archiveId: hit.archiveId,
            reused: true,
            naturalVoice,
            usage: freeUsage(hit.speech.usage),
          };
        }
      }

      await enforce('speak');

      const key = finalInput.forceNew ? `${hash}:${Date.now()}:${Math.random()}` : hash;
      const { value, shared } = await speakInFlight.run(key, async () => {
        const speech = await deps.synthesize(finalInput, ctx?.payer);
        const archiveId = await deps.archiveSpeech({
          hash,
          input: finalInput,
          speech,
          source,
          ownerUid: ctx?.scopeUid,
          apiKeyId: ctx?.apiKeyId,
        });
        return { ...speech, archiveId, reused: false, naturalVoice };
      });
      return shared
        ? { ...value, reused: true, naturalVoice, usage: freeUsage(value.usage) }
        : value;
    },

    async direct(
      input: DirectInput,
      source: 'mcp' | 'api',
      ctxOrPayer?: BotRequestContext | BillingActor,
    ): Promise<DirectServiceResult> {
      return runDirect(input, source, normalizeContext(ctxOrPayer));
    },
  };
}
