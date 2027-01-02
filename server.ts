import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  createSlidingWindowLimiter,
  extractBearerToken,
  extractBotApiKey,
  parseEmailList,
  parsePublicSignup,
  resolveRole,
  type StudioRole,
} from './src/server/authGuard.ts';
import {
  botSpeakBillableChars,
  handleMcpJsonRpc,
  mcpHistoryScope,
  validateBotSpeakPayload,
  type BotSpeakInput,
} from './src/server/botMcp.ts';
import {
  clearAllBotRecords,
  deleteBotRecord,
  deleteUserBotArchive,
  findCachedBotDirect,
  findReusableBotSpeech,
  getAdminServices,
  getBotUsageLedger,
  saveBotDirect,
  getBotArchiveSnapshot,
  getBotAudioBuffer,
  recordBotDirectUsage,
  recordBotSpeechArchive,
  resetBotUsageLedger,
  startBotCleanupScheduler,
} from './src/server/botArchiveStore.ts';
import { isSafeBotRecordId } from './src/server/botArchiveUtils.ts';
import { loadFirebaseServerConfig } from './src/server/firebaseConfig.ts';
import { isFirestoreDailyQuotaError } from './src/server/firestoreQuota.ts';
import { asyncRoute, expressErrorHandler, installProcessGuards } from './src/server/processGuards.ts';
import { USER_AGENT } from './src/server/userAgent.ts';
import { parseBotLimits, parsePersonalKeyDailyLimit } from './src/server/botGuard.ts';
import { createRoleClaimRevoker, syncRoleClaim } from './src/server/roleClaims.ts';
import { measureAudioDuration } from './src/server/audioDuration.ts';
import {
  checkVoiceAccess,
  collectVoiceRefs,
  finalizeVoiceCreation,
  voiceLimitFor,
  VoiceLimitError,
  VoiceNotAllowedError,
} from './src/server/voiceOwnership.ts';
import {
  claimVoiceIfUnregistered,
  deleteVoiceCounter,
  getVoice,
  hardDeleteVoice,
  listExpiredDeletedVoices,
  listVoicesOwnedBy,
  markVoiceDeleted,
  registerVoice,
  registerVoiceWithLimit,
} from './src/server/voiceRegistry.ts';
import {
  checkApiKeyLegalAcceptance,
  createCachedLegalStore,
  createLegalStore,
  validateLegalAcceptPayload,
} from './src/server/legalStore.ts';
import {
  computePurgeAfterMs,
  runRetentionCleanup,
  startRetentionCleanupScheduler,
} from './src/server/consentRetention.ts';
import { deleteUserAccount } from './src/server/accountDeletion.ts';
import {
  VOICE_CLONE_CONSENT_VERSION,
  buildLegalStatus,
  isAppLegalAccepted,
  isVoiceCloneConsentAccepted,
} from './src/shared/legal/versions.ts';
import { buildHealthPayload } from './src/shared/legal/contact.ts';
import { saveUserRecording } from './src/server/historyStore.ts';
import { bodyLimitFor, securityHeaders } from './src/server/httpHardening.ts';
import {
  clientIpFromRequest,
  createPostAuthLargeBodyParser,
  createPreAuthGuard,
  createPreAuthJsonParser,
  parseFloodGuardConfig,
} from './src/server/floodGuards.ts';
import {
  authorizeApiRequest,
  classifyApiPath,
  needsTokenRefresh,
  requiresAppLegalAcceptance,
  type ApiActor,
} from './src/server/apiAccess.ts';
import { authenticateApiKeyRequest, type ResolvedApiKeyIdentity } from './src/server/apiKeyAuth.ts';
import { createApiKeyRouter } from './src/server/apiKeyRoutes.ts';
import { createApiKeyStore } from './src/server/apiKeyStore.ts';
import { BotLimitError, createBotService, type BotRequestContext } from './src/server/botService.ts';
import {
  buildStyleDirective,
  buildVoiceConfig,
  isCustomVoiceId,
  billableChars,
  sanitizeTextForModel,
  supportsSpeechMetadata,
  validateSpeakRequest,
} from './src/server/ttsPayload.ts';
import { chooseTtsBackend, readTtsBackendConfig } from './src/server/ttsBackend.ts';
import {
  ensureWavBuffer,
  getWavDurationSeconds,
  inspectWavForBilling,
  stitchWavClips,
  type StitchedSegmentTime,
} from './src/server/wavUtils.ts';
import {
  acceptNaturalized,
  naturalizeBillableChars,
  naturalizeInstruction,
  validateNaturalizeRequest,
} from './src/server/naturalVoice.ts';
import { billableTextChars } from './src/shared/pauseTags.ts';
import {
  withRateLimitRetry,
} from './src/server/retryUtils.ts';
import {
  mapUpstreamError,
  mapUpstreamHttpStatus,
} from './src/server/upstreamErrors.ts';
import { encodeWavBytesToMp3 } from './src/utils/mp3Encoder.ts';
import { estimateUsageCost } from './src/shared/costUtils.ts';
import { createCreditStore, InsufficientCreditsError } from './src/server/creditStore.ts';
import { isFreeRole, sendInsufficientCredits, sendKeyLimitError, withCharge, type BillingActor, type Quote } from './src/server/billing.ts';
import { createConfigStore, createFirestoreConfigBackend, createMemoryConfigBackend } from './src/server/configStore.ts';
import {
  ConsentAudioStorageError,
  saveConsentAudioStrict,
  validateVoiceDesignPayload,
  validateVoiceReplicatePayload,
} from './src/server/voiceValidation.ts';
import { buildDesignVoiceBody, buildReplicateVoiceBody, extractVoiceRef } from './src/server/voicesApi.ts';
import {
  PricingError,
  quoteDirect,
  quoteSpeak,
  quoteTranscribe,
  quoteVoiceCreation,
  type PaidFeature,
  type PricingTable,
} from './src/shared/pricing.ts';
import { EMOTION_PRESETS, PREBUILT_GEMINI_VOICES, SUPPORTED_LANGUAGES, getVoicePreviewSample } from './src/shared/catalog.ts';
import { getOrCreatePreview, previewObjectPath } from './src/server/previewCache.ts';
import { createCatalogVoiceResolver } from './src/server/catalogVoices.ts';
import { createFirestoreSlipRepo, createMemorySlipRepo, createSlipService } from './src/server/slipStore.ts';
import { createCreditRouter } from './src/server/creditRoutes.ts';
import { createAdminRouter } from './src/server/adminRoutes.ts';
import {
  createCachedLoginAccountStore,
  createFirestoreLoginAccountStore,
  createLoginAccountRouter,
  createMemoryLoginAccountStore,
  resolveAccountRole,
} from './src/server/loginAccounts.ts';
import { usernameFromLoginEmail } from './src/shared/loginAccount.ts';
import {
  normalizeContexts,
  normalizeGender,
  normalizePitch,
} from './src/shared/voiceFilter.ts';
import type {
  DirectRequestPayload,
  SpeakRequestPayload,
  SpeakResponsePayload,
  VoiceEntry,
} from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getFirebaseProjectId(): string {
  const readFile = (p: string) => {
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  };
  return loadFirebaseServerConfig(process.env, readFile, process.cwd()).projectId;
}

function getFirebaseAdminAuth() {
  const projectId = getFirebaseProjectId();
  const adminApp = getApps().length
    ? getApp()
    : initializeApp(projectId ? { projectId } : undefined);
  return getAdminAuth(adminApp);
}

let cachedClients: { apiKey: string; ai: GoogleGenAI; ttsAi: GoogleGenAI } | null = null;

function getClients(): { ai: GoogleGenAI; ttsAi: GoogleGenAI } {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (cachedClients && cachedClients.apiKey === apiKey) {
    return { ai: cachedClients.ai, ttsAi: cachedClients.ttsAi };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': USER_AGENT,
      },
    },
  });

  // speechMetadata, speechConfig, and Gemini 3.8 TTS require v1beta
  const ttsAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': USER_AGENT,
      },
    },
  });

  cachedClients = { apiKey, ai, ttsAi };
  return { ai, ttsAi };
}

let cachedVertexTts: { key: string; client: GoogleGenAI } | null = null;

/**
 * TTS client for one synthesis call. Default = AI Studio key (unchanged).
 * TTS_BACKEND=vertex switches non-custom voices to Vertex AI via the service account;
 * cloned/designed voices always stay on AI Studio (see ttsBackend.ts).
 */
function getTtsClient(voiceRefs: string[]): GoogleGenAI {
  const cfg = readTtsBackendConfig(process.env);
  if (chooseTtsBackend(cfg, voiceRefs) !== 'vertex') return getClients().ttsAi;
  const key = `${cfg.project}|${cfg.location}`;
  if (!cachedVertexTts || cachedVertexTts.key !== key) {
    cachedVertexTts = {
      key,
      client: new GoogleGenAI({
        vertexai: true,
        project: cfg.project,
        location: cfg.location,
        httpOptions: { headers: { 'User-Agent': USER_AGENT } },
      }),
    };
  }
  console.log('[tts] backend=vertex');
  return cachedVertexTts.client;
}

function extractApiErrorMessage(err: unknown): { status: number; code: string; message: string } {
  return mapUpstreamError(err);
}

interface SynthesizedClipResult {
  wav: Buffer;
  inputTokens: number;
  outputTokens: number;
}

async function synthesizeSingleCall(params: {
  model: SpeakRequestPayload['model'];
  voiceRef: string;
  text: string;
  style: string;
}): Promise<SynthesizedClipResult> {
  const cleanText = sanitizeTextForModel(params.text, params.model);
  const useMetadata = supportsSpeechMetadata(params.model);

  const part: Record<string, unknown> = useMetadata
    ? {
        text: cleanText,
        ...(params.style ? { speechMetadata: { style: params.style } } : {}),
      }
    : {
        text: params.style ? `Speak in this style (${params.style}): ${cleanText}` : cleanText,
      };

  const ttsAi = getTtsClient([params.voiceRef]);
  const response = await withRateLimitRetry(
    () =>
      ttsAi.models.generateContent({
        model: params.model,
        contents: [
          {
            role: 'user',
            parts: [part as never],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: buildVoiceConfig(params.voiceRef) as never,
          },
        },
      }),
    { maxRetries: 2 },
  );

  const audioPart = response.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data,
  );
  const base64Audio = audioPart?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS did not return audio data for this text.');
  }

  const rawBuf = Buffer.from(base64Audio, 'base64');
  const usageMeta = response.usageMetadata;
  return {
    wav: ensureWavBuffer(rawBuf),
    inputTokens: Number(usageMeta?.promptTokenCount ?? 0),
    outputTokens: Number(usageMeta?.candidatesTokenCount ?? 0),
  };
}

async function synthesizeDualCall(data: SpeakRequestPayload): Promise<SynthesizedClipResult> {
  const speakerA = data.speakerAName || 'SpeakerA';
  const speakerB = data.speakerBName || 'SpeakerB';
  const useMetadata = supportsSpeechMetadata(data.model);

  // If the chosen model doesn't support dual speaker (e.g., flash-lite-tts), fall back cleanly per-segment stitching
  const isLiteModel = data.model === 'gemini-3.8-flash-lite-tts';
  if (isLiteModel) {
    const clips: Array<{ wav: Buffer; pauseAfterMs: number }> = [];
    let totalInput = 0;
    let totalOutput = 0;
    for (const seg of data.segments) {
      const voiceRef = seg.speaker === 'B' ? data.secondaryVoiceRef || 'Puck' : data.voiceRef;
      const style = buildStyleDirective({
        emotion: seg.emotion,
        customStyle: seg.customStyle || data.globalStyle,
        language: data.language,
        speed: seg.speed || data.globalSpeed,
        ultraHuman: data.ultraHuman,
      });
      const result = await synthesizeSingleCall({
        model: data.model,
        voiceRef,
        text: seg.text,
        style,
      });
      totalInput += result.inputTokens;
      totalOutput += result.outputTokens;
      clips.push({ wav: result.wav, pauseAfterMs: seg.pauseAfterMs });
    }
    return {
      wav: stitchWavClips(clips).wav,
      inputTokens: totalInput,
      outputTokens: totalOutput,
    };
  }

  const parts = data.segments.map((seg) => {
    const speakerLabel = seg.speaker === 'B' ? speakerB : speakerA;
    const cleanText = sanitizeTextForModel(seg.text, data.model);
    const style = buildStyleDirective({
      emotion: seg.emotion,
      customStyle: seg.customStyle || data.globalStyle,
      language: data.language,
      speed: seg.speed || data.globalSpeed,
      ultraHuman: data.ultraHuman,
    });

    if (useMetadata) {
      return {
        text: `${speakerLabel}: ${cleanText}`,
        speechMetadata: {
          speaker: speakerLabel,
          ...(style ? { style } : {}),
        },
      };
    }

    return {
      text: `${speakerLabel}: ${cleanText}`,
    };
  });

  const ttsAi = getTtsClient([data.voiceRef, data.secondaryVoiceRef || 'Puck']);
  const response = await withRateLimitRetry(
    () =>
      ttsAi.models.generateContent({
        model: data.model,
        contents: [
          {
            role: 'user',
            parts: parts as never[],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                {
                  speaker: speakerA,
                  voiceConfig: buildVoiceConfig(data.voiceRef) as never,
                },
                {
                  speaker: speakerB,
                  voiceConfig: buildVoiceConfig(data.secondaryVoiceRef || 'Puck') as never,
                },
              ],
            },
          },
        },
      }),
    { maxRetries: 2 },
  );

  const audioPart = response.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data,
  );
  const base64Audio = audioPart?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Gemini Dual-Speaker TTS did not return audio data.');
  }

  const usageMeta = response.usageMetadata;
  return {
    wav: ensureWavBuffer(Buffer.from(base64Audio, 'base64')),
    inputTokens: Number(usageMeta?.promptTokenCount ?? 0),
    outputTokens: Number(usageMeta?.candidatesTokenCount ?? 0),
  };
}

async function startServer() {
  installProcessGuards(process, console.error);
  if (parseEmailList(process.env.OWNER_EMAILS).size === 0 && parseEmailList(process.env.ALLOWED_EMAILS).size === 0) {
    console.warn('[auth] OWNER_EMAILS and ALLOWED_EMAILS are both empty — nobody can sign in.');
  }
  const app = express();
  app.disable('x-powered-by');
  // Cloud Run sits behind one Google front end: trust it so req.ip is the real client
  app.set('trust proxy', 1);
  // "/API/Bot/History" must not reach "/api/bot/history" handlers (defense in depth; the gate also lowercases)
  app.set('case sensitive routing', true);
  app.use(securityHeaders);
  const jsonSmall = express.json({ limit: bodyLimitFor('/') });
  const jsonParsers = {
    '1mb': jsonSmall,
    '12mb': express.json({ limit: '12mb' }),
    '35mb': express.json({ limit: '35mb' }),
  };
  // SEC-004: Only parse <= 1 MB before auth; large-body routes parse after the /api auth gate.
  app.use(createPreAuthJsonParser(jsonSmall));

  // Public health check for Cloud Run container readiness (exposes no secrets)
  app.get('/api/health', (_req, res) => {
    res.json(buildHealthPayload(process.env));
  });

  // SEC-003: Pre-auth per-IP sliding-window limiter + stricter failed-auth cooldown
  const preAuthGuard = createPreAuthGuard(parseFloodGuardConfig(process.env));

  const generalApiLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });
  const paidApiLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: 20,
  });
  const botGeneralLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });
  const botPaidLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: 20,
  });

  async function synthesizeForBot(input: BotSpeakInput) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }

    const style = buildStyleDirective({
      emotion: input.emotion,
      customStyle: input.style,
      language: input.language,
      speed: input.speed,
      ultraHuman: input.ultraHuman,
    });

    const resSingle = await synthesizeSingleCall({
      model: input.model,
      voiceRef: input.voice,
      text: input.text,
      style,
    });

    const durationSec = getWavDurationSeconds(resSingle.wav);
    const usage = estimateUsageCost({
      model: input.model,
      action: 'generate',
      inputTokens: resSingle.inputTokens || undefined,
      outputTokens: resSingle.outputTokens || undefined,
      fallbackTextLength: billableTextChars(input.text),
      fallbackDurationSec: durationSec,
    });

    let outBuffer: Buffer = resSingle.wav;
    let mimeType = 'audio/wav';
    let format: 'mp3' | 'wav' = 'wav';

    if (input.format === 'mp3') {
      const mp3Bytes = encodeWavBytesToMp3(new Uint8Array(resSingle.wav), 128);
      outBuffer = Buffer.from(mp3Bytes);
      mimeType = 'audio/mpeg';
      format = 'mp3';
    }

    return {
      buffer: outBuffer,
      audioBase64: outBuffer.toString('base64'),
      mimeType,
      format,
      durationSec,
      fileSizeBytes: outBuffer.length,
      modelUsed: input.model,
      voiceUsed: input.voice,
      usage,
    };
  }

  async function runNaturalize(input: {
    segments: string[];
    language: string;
    naturalVoiceTags?: import('./src/shared/pauseTags.ts').NaturalVoiceTag[];
  }) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }

    const totalChars = naturalizeBillableChars(input.segments);
    const langInfo = SUPPORTED_LANGUAGES.find((l) => l.code === input.language);
    const { ai } = getClients();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: JSON.stringify({ segments: input.segments }),
      config: {
        systemInstruction: naturalizeInstruction(
          langInfo && langInfo.code !== 'auto' ? langInfo.labelEn : null,
          input.naturalVoiceTags,
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            segments: {
              type: Type.ARRAY,
              items: { type: Type.STRING, description: 'The same segment text with tags inserted.' },
            },
          },
          required: ['segments'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as { segments?: unknown };
    const proposed = Array.isArray(parsed.segments) ? parsed.segments : [];
    const segments = input.segments.map((original, i) =>
      acceptNaturalized(original, typeof proposed[i] === 'string' ? proposed[i] : '', input.naturalVoiceTags),
    );
    const unchanged = segments.filter((s, i) => s === input.segments[i]).length;

    const usage = estimateUsageCost({
      model: 'gemini-4-hydrogen',
      action: 'direct',
      inputTokens: response.usageMetadata?.promptTokenCount,
      outputTokens: response.usageMetadata?.candidatesTokenCount,
      fallbackTextLength: totalChars,
      fallbackDurationSec: 4,
    });

    return {
      text: segments.join('\n'),
      segments,
      unchanged,
      usage,
    };
  }

  async function fetchProjectCustomVoices() {
    if (!process.env.GEMINI_API_KEY) return [];
    const url = 'https://generativelanguage.googleapis.com/v1beta/voices';
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'x-goog-api-key': process.env.GEMINI_API_KEY,
        'User-Agent': USER_AGENT,
      },
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return [];
    const rawVoices = Array.isArray(data?.voices) ? data.voices : [];
    return rawVoices
      .filter((v: Record<string, unknown>) => {
        const id = String(v.name ?? v.id ?? '');
        const type = String(v.type ?? v.voiceType ?? '').toLowerCase();
        return (
          isCustomVoiceId(id) ||
          id.includes('voices/voice_') ||
          type.includes('prompted') ||
          type.includes('replicated')
        );
      })
      .map((v: Record<string, unknown>) => {
        const rawId = String(v.id ?? v.name ?? '').replace(/^voices\//, '');
        const typeStr = String(v.type ?? v.voiceType ?? '').toLowerCase();
        return {
          voiceRef: rawId,
          name: String(v.displayName ?? v.display_name ?? rawId),
          kind: typeStr.includes('prompted') ? 'designed' : 'replicated',
          description: String(v.description ?? ''),
        };
      });
  }

  // Voice ownership: who is calling, and may they use these voices?
  type Actor = { uid: string; role: StudioRole };
  let botOwnerUidCache = '';
  async function resolveBotOwnerUid(): Promise<string> {
    if (botOwnerUidCache) return botOwnerUidCache;
    // The FIRST address in OWNER_EMAILS is the primary owner: the bot acts as this account,
    // and only this account claims legacy (unregistered) voices.
    const firstOwner = [...parseEmailList(process.env.OWNER_EMAILS)][0];
    if (!firstOwner) throw new Error('OWNER_EMAILS is empty: no owner account for the bot.');
    botOwnerUidCache = (await getFirebaseAdminAuth().getUserByEmail(firstOwner)).uid; // throws → no fake uid
    return botOwnerUidCache;
  }
  async function deleteGeminiVoice(voiceRef: string): Promise<Response> {
    return fetch(`https://generativelanguage.googleapis.com/v1beta/voices/${voiceRef}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'User-Agent': USER_AGENT },
    });
  }
  type AuthLocals = {
    uid: string;
    email: string;
    actor: ApiActor;
    role: StudioRole;
    tokenRole?: unknown;
    voiceUid?: string;
    voiceRole?: StudioRole;
    onBehalfOf?: string;
    apiKey?: {
      id: string;
      name: string;
      kind: 'personal' | 'service';
      dailyCreditLimit: number | null;
      naturalVoiceTags?: import('./src/shared/pauseTags.ts').NaturalVoiceTag[];
    };
  };
  /** Google accounts by the email lists; username/password accounts by their stored role. */
  function roleOfIdentity(identity: { email?: string; email_verified?: boolean; uid?: string }): Promise<StudioRole | null> {
    return resolveAccountRole(identity, loginAccountStore, (id) =>
      resolveRole(
        id,
        parseEmailList(process.env.OWNER_EMAILS),
        parseEmailList(process.env.ALLOWED_EMAILS),
        parseEmailList(process.env.USER_EMAILS),
        parsePublicSignup(process.env.PUBLIC_SIGNUP),
      ),
    );
  }
  const roleOfEmail = (email: string, uid: string) => roleOfIdentity({ email, email_verified: true, uid });
  async function actorFrom(res: express.Response): Promise<Actor> {
    const a = res.locals.authUser as AuthLocals;
    if (a.actor === 'bot') return { uid: await resolveBotOwnerUid(), role: 'owner' };
    if (a.actor === 'service_key') return { uid: a.voiceUid || a.uid, role: a.voiceRole ?? 'user' };
    return { uid: a.uid, role: a.role };
  }
  async function assertVoicesAllowed(refs: string[], actor: Actor): Promise<void> {
    const access = await checkVoiceAccess(refs, actor, getVoice);
    if (!access.ok) throw new VoiceNotAllowedError(access.voiceRef);
  }
  function sendVoiceNotAllowed(res: express.Response, err: VoiceNotAllowedError) {
    res.status(403).json({ code: 'VOICE_NOT_ALLOWED', voiceRef: err.voiceRef, error: err.message });
  }

  // Credits (spec §5.2–5.3): wallets and admin config are server-only Firestore data.
  const adminServices = getAdminServices();
  const loginAccountStore = createCachedLoginAccountStore(
    adminServices ? createFirestoreLoginAccountStore(adminServices.db) : createMemoryLoginAccountStore(),
  );
  const creditStore = createCreditStore({
    hasCredentials: Boolean(adminServices),
    production: process.env.NODE_ENV === 'production',
    db: adminServices?.db,
    allowMemoryInProduction: process.env.ALLOW_MEMORY_CREDIT_STORE === 'true',
  });
  const apiKeyStore = createApiKeyStore({
    hasCredentials: Boolean(adminServices),
    production: process.env.NODE_ENV === 'production',
    db: adminServices?.db,
    allowMemoryInProduction: process.env.ALLOW_MEMORY_CREDIT_STORE === 'true',
  });
  const configStore = createConfigStore(
    adminServices ? createFirestoreConfigBackend(adminServices.db) : createMemoryConfigBackend(),
  );
  const legalStore = createCachedLegalStore(createLegalStore(adminServices?.db));
  const roleClaimRevoker = createRoleClaimRevoker();
  const executeRetentionCleanup = () =>
    runRetentionCleanup({
      listExpiredDeletedVoices,
      deleteConsentFile: async (storagePath) => {
        if (!storagePath.startsWith('consent/')) return false;
        const bucket = getAdminServices()?.bucket;
        if (!bucket) return false;
        try {
          await bucket.file(storagePath).delete({ ignoreNotFound: true });
          return true;
        } catch (err) {
          if ((err as { code?: number }).code === 404) return false;
          throw err;
        }
      },
      hardDeleteVoice,
      listExpiredLegalAcceptances: (nowMs) => legalStore.listExpiredDeleted(nowMs),
      hardDeleteLegalAcceptance: (uid) => legalStore.hardDelete(uid),
    });
  const slipService = createSlipService({
    repo: (() => {
      if (adminServices?.bucket) return createFirestoreSlipRepo(adminServices.db, adminServices.bucket);
      if (process.env.NODE_ENV === 'production' && process.env.ALLOW_MEMORY_CREDIT_STORE !== 'true') {
        throw new Error('Slip store requires Firestore and a Storage bucket in production');
      }
      return createMemorySlipRepo();
    })(),
    credits: creditStore,
    getPacks: () => configStore.getPacks(),
  });
  async function billingActorFrom(res: express.Response): Promise<BillingActor> {
    const a = res.locals.authUser as AuthLocals;
    if (a.actor === 'bot') return { uid: await resolveBotOwnerUid(), role: 'owner', actor: 'bot' };
    if (a.actor === 'service_key') {
      return { uid: a.uid, role: 'owner', actor: 'service_key', apiKey: a.apiKey };
    }
    if (a.actor === 'personal_key') {
      return { uid: a.uid, role: a.role, actor: 'personal_key', apiKey: a.apiKey };
    }
    return { uid: a.uid, role: a.role, actor: 'user' };
  }
  /** Free roles skip the price table (and its per-request limits); usage is still recorded. */
  async function quoteFor(
    payer: BillingActor,
    feature: PaidFeature,
    model: string,
    units: number,
    price: (t: PricingTable) => number,
  ): Promise<Quote> {
    const free = isFreeRole(payer);
    if (free && payer.apiKey?.dailyCreditLimit == null) {
      return { credits: 0, feature, model, units };
    }
    const priced = price(await configStore.getPricing());
    if (free) {
      payer.dailyLimitCredits = priced;
      return { credits: 0, feature, model, units };
    }
    return { credits: priced, feature, model, units };
  }
  /** Gemini answered with an HTTP error inside a charged call: throw so the charge is refunded. */
  class UpstreamHttpError extends Error {
    public status: number;
    public code: string;
    constructor(status: number, rawMessage: string, context = 'gemini') {
      const mapped = mapUpstreamHttpStatus(status, rawMessage, context);
      super(mapped.message);
      this.status = mapped.status;
      this.code = mapped.code;
    }
  }
  function sendBillingError(res: express.Response, err: unknown): boolean {
    if (sendKeyLimitError(res, err)) return true;
    if (err instanceof PricingError) {
      res.status(400).json({ code: err.code, error: err.message });
      return true;
    }
    if (err instanceof InsufficientCreditsError) {
      sendInsufficientCredits(res, err);
      return true;
    }
    if (err instanceof VoiceLimitError) {
      res.status(409).json({ code: 'VOICE_LIMIT', limit: err.limit, error: err.message });
      return true;
    }
    if (err instanceof ConsentAudioStorageError) {
      res.status(err.status).json({ code: err.code, error: err.message });
      return true;
    }
    if (err instanceof UpstreamHttpError) {
      res.status(err.status).json({ code: err.code, error: err.message });
      return true;
    }
    return false;
  }
  /** Voice cap (spec §5.11): false (and a 409 sent) when the account already has its maximum. */
  async function hasVoiceSlot(res: express.Response, actor: Actor): Promise<boolean> {
    const limit = voiceLimitFor(actor.role, process.env);
    if ((await listVoicesOwnedBy(actor.uid)).length < limit) return true;
    res.status(409).json({ code: 'VOICE_LIMIT', limit, error: `Voice limit reached (${limit}). Delete a voice first.` });
    return false;
  }
  /** Keeps a server-side copy of the spoken consent as mandatory evidence (spec §5.6, SEC-011). */
  async function storeConsentAudio(uid: string, voiceRef: string, base64: string, mimeType?: string): Promise<string> {
    return saveConsentAudioStrict({
      bucket: getAdminServices()?.bucket,
      uid,
      voiceRef,
      base64,
      mimeType,
    });
  }

  // Bot cost guard: reuse identical results, share identical in-flight work, daily/monthly caps
  const defaultBotPayer = async (): Promise<BillingActor> => ({
    uid: await resolveBotOwnerUid(),
    role: 'owner',
    actor: 'bot',
  });
  const personalKeyDailySpeakLimit = parsePersonalKeyDailyLimit(process.env);
  const botService = createBotService({
    limits: parseBotLimits(process.env),
    consumePersonalKeyDailyRequest: async (keyId, ownerUid) => {
      await apiKeyStore.consumePersonalKeyDailyRequest(keyId, ownerUid, personalKeyDailySpeakLimit);
    },
    precheckNaturalSpeakCredits: async ({ input, directSegments, payer }) => {
      if (isFreeRole(payer)) return;
      const pricing = await configStore.getPricing();
      const directCredits = quoteDirect(pricing, naturalizeBillableChars(directSegments));
      const speakCredits = quoteSpeak(pricing, input.model, botSpeakBillableChars(input));
      const required = directCredits + speakCredits;
      const balance = await creditStore.getBalance(payer.uid);
      if (balance < required) {
        throw new InsufficientCreditsError(required, balance);
      }
    },
    synthesize: async (input, payer) => {
      const actor = payer ?? (await defaultBotPayer());
      // Legacy fallback when called without BotRequestContext.checkVoice (managed keys check before cache lookup)
      if (actor.actor !== 'personal_key' && actor.actor !== 'service_key' && isCustomVoiceId(input.voice)) {
        await assertVoicesAllowed([input.voice], { uid: actor.uid, role: actor.role });
      }
      const billedChars = botSpeakBillableChars(input);
      const quote = await quoteFor(actor, 'speak', input.model, billedChars, (t) =>
        quoteSpeak(t, input.model, billedChars),
      );
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, actor, quote, () =>
        synthesizeForBot(input),
      );
      return billed.result;
    },
    direct: async (input, payer, hooks) => {
      const actor = payer ?? (await defaultBotPayer());
      const totalChars = naturalizeBillableChars(input.segments);
      const quote = await quoteFor(actor, 'direct', 'gemini-4-hydrogen', totalChars, (t) =>
        quoteDirect(t, totalChars),
      );
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, actor, quote, () =>
        runNaturalize(input),
      );
      if (billed.rollback) hooks?.onCharged?.(billed.rollback);
      return billed.result;
    },
    findReusableSpeech: findReusableBotSpeech,
    archiveSpeech: async ({ hash, input, speech, source, ownerUid, apiKeyId, countInGlobalLedger }) => {
      try {
        const archived = await recordBotSpeechArchive({
          text: input.text,
          voiceUsed: speech.voiceUsed,
          modelUsed: speech.modelUsed,
          language: input.language,
          emotion: input.emotion,
          style: input.style,
          format: speech.format,
          mimeType: speech.mimeType,
          durationSec: speech.durationSec,
          buffer: speech.buffer,
          source,
          usage: speech.usage,
          requestHash: hash,
          ownerUid,
          apiKeyId,
          countInGlobalLedger,
        });
        return archived.id;
      } catch {
        return ''; // archiving must never block bot speech delivery
      }
    },
    findCachedDirect: (hash) => findCachedBotDirect(hash),
    saveDirect: async (args) => {
      try {
        await saveBotDirect(args);
      } catch {
        // telemetry/cache errors must not fail the request
      }
    },
    getLedger: getBotUsageLedger,
  });

  async function buildBotSpeakContext(auth: AuthLocals, input: BotSpeakInput): Promise<BotRequestContext> {
    const isManagedKey = auth.actor === 'personal_key' || auth.actor === 'service_key';
    const voiceActor: Actor =
      auth.actor === 'bot'
        ? { uid: await resolveBotOwnerUid(), role: 'owner' }
        : auth.actor === 'service_key'
          ? { uid: auth.voiceUid || auth.uid, role: auth.voiceRole ?? 'user' }
          : { uid: auth.uid, role: auth.role };
    const payer: BillingActor =
      auth.actor === 'bot'
        ? { uid: await resolveBotOwnerUid(), role: 'owner', actor: 'bot' }
        : auth.actor === 'service_key'
          ? { uid: auth.uid, role: 'owner', actor: 'service_key', apiKey: auth.apiKey }
          : auth.actor === 'personal_key'
            ? { uid: auth.uid, role: auth.role, actor: 'personal_key', apiKey: auth.apiKey }
            : { uid: auth.uid, role: auth.role, actor: 'user' };

    return {
      scopeUid: isManagedKey ? voiceActor.uid : undefined,
      apiKeyId: auth.apiKey?.id,
      defaultNaturalVoiceTags: auth.apiKey?.naturalVoiceTags,
      payer,
      checkVoice: async () => {
        if (isCustomVoiceId(input.voice)) {
          await assertVoicesAllowed([input.voice], voiceActor);
        }
      },
    };
  }

  async function buildBotDirectContext(auth: AuthLocals): Promise<BotRequestContext> {
    const isManagedKey = auth.actor === 'personal_key' || auth.actor === 'service_key';
    const voiceUid = auth.actor === 'service_key' ? auth.voiceUid || auth.uid : auth.uid;
    const payer: BillingActor =
      auth.actor === 'bot'
        ? { uid: await resolveBotOwnerUid(), role: 'owner', actor: 'bot' }
        : auth.actor === 'service_key'
          ? { uid: auth.uid, role: 'owner', actor: 'service_key', apiKey: auth.apiKey }
          : auth.actor === 'personal_key'
            ? { uid: auth.uid, role: auth.role, actor: 'personal_key', apiKey: auth.apiKey }
            : { uid: auth.uid, role: auth.role, actor: 'user' };

    return {
      scopeUid: isManagedKey ? voiceUid : undefined,
      apiKeyId: auth.apiKey?.id,
      defaultNaturalVoiceTags: auth.apiKey?.naturalVoiceTags,
      payer,
    };
  }

  // Zero-Trust Server Auth Gate: Every /api/* route (except /api/health) requires EITHER
  // a verified Firebase ID token, OR a personal/service API key.
  app.use('/api', asyncRoute(async (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }

    // SEC-003: Pre-auth per-IP rate limit and failed-auth cooldown before any auth lookup
    const ip = clientIpFromRequest(req);
    const preAuthBlock = preAuthGuard.checkIncoming(ip);
    if (preAuthBlock) {
      res.setHeader('Retry-After', String(preAuthBlock.retryAfterSec));
      res.status(preAuthBlock.status).json({
        code: preAuthBlock.code,
        error: preAuthBlock.error,
      });
      return;
    }

    // Case-insensitive classification (Express routing ignores case) — see apiAccess.ts
    const route = classifyApiPath(req.path, req.method);
    const isPaidEndpoint = route.paid;

    // Path A: API Key authentication (personal vxk_ key or service vxs_ key)
    const keyAuth = await authenticateApiKeyRequest(req.headers, {
      apiKeys: apiKeyStore,
      roleOfEmail,
      ip: req.ip,
    });
    if (keyAuth.matched) {
      if (!keyAuth.ok) {
        if (keyAuth.status === 401) {
          const failBlock = preAuthGuard.recordAuthFailure(ip);
          if (failBlock) {
            res.setHeader('Retry-After', String(failBlock.retryAfterSec));
            res.status(failBlock.status).json({ code: failBlock.code, error: failBlock.error });
            return;
          }
        }
        res.status(keyAuth.status).json({ code: keyAuth.code, error: keyAuth.error });
        return;
      }
      const identity = keyAuth.identity;
      const access = authorizeApiRequest({
        path: req.path,
        method: req.method,
        actor: identity.actor,
        role: identity.role,
      });
      if (!access.ok) {
        res.status(access.status).json({
          code: access.code,
          error:
            access.code === 'OWNER_AUTH_REQUIRED'
              ? 'Bot API keys cannot access owner management or bot history endpoints. Sign in with the owner Google account.'
              : 'API keys are only allowed on /mcp, POST /api/bot/speak, and /api/bot/history.',
        });
        return;
      }
      // SEC-008: Personal API keys must pass the same current Terms/Privacy acceptance gate (service keys exempt)
      const keyLegal = await checkApiKeyLegalAcceptance(identity, legalStore, {
        path: req.path,
        method: req.method,
      });
      if (!keyLegal.allowed) {
        res.status(keyLegal.status).json({
          code: keyLegal.code,
          error: keyLegal.error,
          legal: keyLegal.legal,
        });
        return;
      }
      const generalCheck = botGeneralLimiter.check(identity.limiterKey);
      if (!generalCheck.allowed) {
        res.setHeader('Retry-After', String(generalCheck.retryAfterSec));
        res.status(429).json({
          code: 'RATE_LIMITED',
          error: `Bot rate limit exceeded. Please wait ${generalCheck.retryAfterSec}s.`,
        });
        return;
      }
      if (isPaidEndpoint) {
        const paidCheck = botPaidLimiter.check(identity.limiterKey);
        if (!paidCheck.allowed) {
          res.setHeader('Retry-After', String(paidCheck.retryAfterSec));
          res.status(429).json({
            code: 'RATE_LIMITED',
            error: `Bot synthesis rate limit reached to protect billing. Please wait ${paidCheck.retryAfterSec}s.`,
          });
          return;
        }
      }
      res.locals.authUser = identity;
      next();
      return;
    }

    // Path B: Verified Firebase Google Sign-In ID token (owner allowlist)
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      const failBlock = preAuthGuard.recordAuthFailure(ip);
      if (failBlock) {
        res.setHeader('Retry-After', String(failBlock.retryAfterSec));
        res.status(failBlock.status).json({ code: failBlock.code, error: failBlock.error });
        return;
      }
      res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Authentication required. Sign in with an authorized Google account or provide a valid X-Bot-Api-Key.',
      });
      return;
    }

    try {
      const decoded = await getFirebaseAdminAuth().verifyIdToken(token);
      const role = await roleOfIdentity(decoded);
      const tokenRole = (decoded as { vcRole?: unknown }).vcRole;
      if (!role) {
        // SEC-009: If the disallowed account's token still carries vcRole, clear the claim and revoke refresh tokens
        if (tokenRole) {
          try {
            await roleClaimRevoker.revokeIfClaimPresent(getFirebaseAdminAuth(), decoded.uid, tokenRole);
          } catch (err) {
            console.error('[auth] Could not revoke vcRole claim:', err instanceof Error ? err.message : err);
          }
        }
        res.status(403).json({
          code: 'EMAIL_NOT_ALLOWED',
          email: decoded.email || null,
          error: 'Access denied. This studio is restricted to authorized accounts only.',
        });
        return;
      }
      // SEC-009: On role downgrade, sync vcRole and revoke refresh tokens immediately
      if (tokenRole) {
        try {
          await roleClaimRevoker.syncDowngradeIfNeeded(getFirebaseAdminAuth(), decoded.uid, tokenRole, role);
        } catch (err) {
          console.error('[auth] Could not sync downgraded vcRole claim:', err instanceof Error ? err.message : err);
        }
      }
      const access = authorizeApiRequest({ path: req.path, method: req.method, actor: 'user', role });
      if (!access.ok) {
        res.status(access.status).json({
          code: access.code,
          error: 'Only the studio owner can use this endpoint.',
        });
        return;
      }

      const limiterKey = decoded.uid || decoded.email || req.ip || 'unknown';
      const generalCheck = generalApiLimiter.check(limiterKey);
      if (!generalCheck.allowed) {
        res.setHeader('Retry-After', String(generalCheck.retryAfterSec));
        res.status(429).json({
          code: 'RATE_LIMITED',
          error: `Too many requests. Please wait ${generalCheck.retryAfterSec}s and try again.`,
        });
        return;
      }

      if (isPaidEndpoint) {
        const paidCheck = paidApiLimiter.check(limiterKey);
        if (!paidCheck.allowed) {
          res.setHeader('Retry-After', String(paidCheck.retryAfterSec));
          res.status(429).json({
            code: 'RATE_LIMITED',
            error: `Synthesis rate limit reached to protect your billing. Please wait ${paidCheck.retryAfterSec}s.`,
          });
          return;
        }
      }

      res.locals.authUser = {
        uid: decoded.uid,
        email: decoded.email || '',
        actor: 'user',
        role,
        tokenRole: (decoded as { vcRole?: unknown }).vcRole,
      };

      // BL-040: Require acceptance of current Terms & Privacy before using studio/API routes
      if (requiresAppLegalAcceptance(req.path, req.method)) {
        const accepted = await legalStore.get(decoded.uid);
        if (!isAppLegalAccepted(accepted)) {
          res.status(403).json({
            code: 'LEGAL_ACCEPTANCE_REQUIRED',
            error: 'Please accept the current Terms of Service and Privacy Policy before continuing.',
            legal: buildLegalStatus(accepted),
          });
          return;
        }
      }

      next();
    } catch (err) {
      // The database being out of quota is not a bad session: do not sign the user out or count a failure
      if (isFirestoreDailyQuotaError(err)) throw err;
      const failBlock = preAuthGuard.recordAuthFailure(ip);
      if (failBlock) {
        res.setHeader('Retry-After', String(failBlock.retryAfterSec));
        res.status(failBlock.status).json({ code: failBlock.code, error: failBlock.error });
        return;
      }
      res.status(401).json({
        code: 'INVALID_TOKEN',
        error: 'Session expired or invalid credentials.',
      });
    }
  }));

  // SEC-004: Parse large JSON bodies (12 MB / 35 MB) only after auth, rate limits, and legal gate pass
  app.use('/api', createPostAuthLargeBodyParser(jsonParsers));

  // Wallet + slip top-ups for the signed-in user (spec §5.5)
  app.use('/api/credits', createCreditRouter({ credits: creditStore, config: configStore, slips: slipService }));

  // Personal API key management for signed-in users (spec §5.7)
  app.use(
    '/api/keys',
    createApiKeyRouter({
      keys: apiKeyStore,
      getMcpUrl: (req) => {
        const base = (process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`).replace(/\/+$/, '');
        return `${base}/mcp`;
      },
    }),
  );

  // Username/password accounts (owner signed in with Google only)
  app.use(
    '/api/admin/login-accounts',
    createLoginAccountRouter({
      store: loginAccountStore,
      auth: getFirebaseAdminAuth,
      deleteAccount: deleteAccountAndData,
    }),
  );

  // Owner-only admin (spec §5.8) — the /api gate answers 403 OWNER_ONLY to everyone else
  app.use(
    '/api/admin',
    createAdminRouter({
      credits: creditStore,
      config: configStore,
      slips: slipService,
      apiKeys: apiKeyStore,
      readSlipImage: async (p) => {
        const bucket = getAdminServices()?.bucket;
        if (!bucket || !p.startsWith('slips/')) return null;
        const file = bucket.file(p);
        const [exists] = await file.exists();
        return exists ? (await file.download())[0] : null;
      },
      findUserByEmail: async (email) => {
        try {
          const u = await getFirebaseAdminAuth().getUserByEmail(email);
          return { uid: u.uid, email: u.email ?? email };
        } catch (err) {
          if ((err as { code?: string }).code === 'auth/user-not-found') return null;
          throw err;
        }
      },
      roleOfEmail,
      runRetentionCleanup: executeRetentionCleanup,
    }),
  );

  // Verified session check endpoint
  app.get('/api/auth/me', asyncRoute(async (_req, res) => {
    const authUser = res.locals.authUser as
      | { uid: string; email: string; role: StudioRole; tokenRole?: unknown }
      | undefined;
    let claimsUpdated = false;
    let claimSyncFailed = false;
    if (authUser?.uid) {
      try {
        claimsUpdated = await syncRoleClaim(getFirebaseAdminAuth(), authUser.uid, authUser.role);
      } catch (err) {
        claimSyncFailed = true;
        console.error('[auth] Could not sync vcRole claim:', err instanceof Error ? err.message : err);
      }
    }
    const legalRec = authUser?.uid ? await legalStore.get(authUser.uid) : null;
    res.json({
      authorized: true,
      uid: authUser?.uid ?? '',
      email: authUser?.email ?? '',
      role: authUser?.role ?? null,
      claimsUpdated,
      // true also for a second device whose cached token predates the claim
      refreshToken: authUser ? needsTokenRefresh(claimsUpdated, authUser.tokenRole, authUser.role) : false,
      claimSyncFailed,
      legal: buildLegalStatus(legalRec),
    });
  }));

  // BL-040: Legal acceptance status & recording (server-side version + timestamp)
  app.get('/api/legal/status', asyncRoute(async (_req, res) => {
    const authUser = res.locals.authUser as { uid: string; actor: 'user' | 'bot' };
    if (authUser.actor !== 'user') {
      res.status(403).json({ code: 'OWNER_AUTH_REQUIRED', error: 'User sign-in required.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ legal: buildLegalStatus(await legalStore.get(authUser.uid)) });
  }));

  app.post('/api/legal/accept', asyncRoute(async (req, res) => {
    const authUser = res.locals.authUser as { uid: string; actor: 'user' | 'bot' };
    if (authUser.actor !== 'user') {
      res.status(403).json({ code: 'OWNER_AUTH_REQUIRED', error: 'User sign-in required.' });
      return;
    }
    const parsed = validateLegalAcceptPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ code: 'LEGAL_VERSION_MISMATCH', error: parsed.error });
      return;
    }
    const updated =
      parsed.data.scope === 'app'
        ? await legalStore.acceptApp(authUser.uid, parsed.data.termsVersion, parsed.data.privacyVersion)
        : await legalStore.acceptVoiceClone(authUser.uid, parsed.data.voiceCloneVersion);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ legal: buildLegalStatus(updated) });
  }));

  function deleteAccountAndData(targetUid: string) {
    return deleteUserAccount(targetUid, {
      deleteUserHistoryAndProfile: async (uid) => {
        const services = getAdminServices();
        let deletedDocs = 0;
        let deletedAudioFiles = 0;
        if (services?.db) {
          const userDoc = services.db.collection('users').doc(uid);
          for (const sub of ['recordings', 'meta', 'favorites', 'customVoices']) {
            const snap = await userDoc.collection(sub).get();
            for (const doc of snap.docs) {
              await doc.ref.delete();
              deletedDocs += 1;
            }
          }
          const rootSnap = await userDoc.get();
          if (rootSnap.exists) {
            await userDoc.delete();
            deletedDocs += 1;
          }
        }
        if (services?.bucket) {
          const [files] = await services.bucket.getFiles({ prefix: `users/${uid}/audio/` });
          for (const f of files) {
            await f.delete({ ignoreNotFound: true }).catch(() => undefined);
            deletedAudioFiles += 1;
          }
        }
        return { deletedDocs, deletedAudioFiles };
      },
      deleteUserBotArchive,
      listVoicesOwnedBy,
      deleteGeminiVoice: async (voiceRef) => {
        if (!process.env.GEMINI_API_KEY) return;
        const resp = await deleteGeminiVoice(voiceRef);
        if (!resp.ok && resp.status !== 404) {
          console.error(`[account-delete] Could not delete Gemini voice ${voiceRef}: HTTP ${resp.status}`);
        }
      },
      deleteVoicePreviews: async (uid) => {
        const bucket = getAdminServices()?.bucket;
        if (!bucket) return;
        await bucket
          .deleteFiles({ prefix: `voice-previews/custom/${uid}/` })
          .catch((err) => console.error('[account-delete] Could not delete voice previews:', err instanceof Error ? err.message : err));
      },
      markVoiceDeleted,
      deleteVoiceCounter,
      purgeUserSlips: (uid) => slipService.purgeUserSlips(uid),
      deleteUserApiKeys: (uid) => apiKeyStore.deletePersonalKeysForUser(uid),
      closeWallet: (uid) => creditStore.closeWallet(uid),
      markLegalDeleted: (uid, nowMs) => legalStore.markAccountDeleted(uid, nowMs),
      deleteAuthUser: async (uid) => {
        try {
          await getFirebaseAdminAuth().deleteUser(uid);
        } catch (err) {
          if ((err as { code?: string }).code !== 'auth/user-not-found') throw err;
        }
      },
    });
  }

  // BL-044: Self-service full account & data deletion (strictly scoped to caller's own uid)
  app.delete('/api/account', asyncRoute(async (req, res) => {
    const authUser = res.locals.authUser as { uid: string; email: string; actor: 'user' | 'bot' };
    if (authUser.actor !== 'user' || !authUser.uid) {
      res.status(403).json({ code: 'OWNER_AUTH_REQUIRED', error: 'User sign-in required.' });
      return;
    }
    if (req.body?.confirm !== true) {
      res.status(400).json({ code: 'CONFIRMATION_REQUIRED', error: 'Explicit confirmation ({ confirm: true }) is required.' });
      return;
    }
    const summary = await deleteAccountAndData(authUser.uid);
    const username = usernameFromLoginEmail(authUser.email);
    if (username) await loginAccountStore.remove(username);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ deleted: true, summary });
  }));

  // 0. Simplified Bot REST API Endpoint (supports JSON base64 or raw MP3/WAV binary)
  app.post('/api/bot/speak', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const validated = validateBotSpeakPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    try {
      const authUser = res.locals.authUser as AuthLocals;
      const ctx = await buildBotSpeakContext(authUser, validated.data);
      const result = await botService.speak(validated.data, 'api', ctx);
      const archiveId = result.archiveId;

      if (validated.data.responseType === 'audio') {
        res.setHeader('Content-Type', result.mimeType);
        res.setHeader('Content-Disposition', `inline; filename="speech.${result.format}"`);
        res.setHeader('X-Audio-Duration-Sec', result.durationSec.toFixed(2));
        res.setHeader('X-Estimated-Cost-Usd', result.usage.estimatedCostUsd.toFixed(6));
        res.setHeader('X-Reused', result.reused ? 'true' : 'false');
        if (archiveId) res.setHeader('X-Archive-Id', archiveId);
        res.send(result.buffer);
        return;
      }

      res.json({
        archiveId: archiveId || undefined,
        reused: result.reused,
        naturalVoice: result.naturalVoice,
        audioBase64: result.buffer.toString('base64'),
        mimeType: result.mimeType,
        format: result.format,
        durationSec: result.durationSec,
        fileSizeBytes: result.buffer.length,
        modelUsed: result.modelUsed,
        voiceUsed: result.voiceUsed,
        usage: result.usage,
      });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      if (err instanceof BotLimitError) {
        res.status(429).json({ code: err.code, error: err.message });
        return;
      }
      if (err instanceof VoiceNotAllowedError) {
        sendVoiceNotAllowed(res, err);
        return;
      }
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 0a. Bot History, Audio Re-Download, Deletion & 30-Day Auto-Cleanup Endpoints
  // Owner Google Sign-In sees owner + legacy records + global summary; personal/service keys see only their own records (SEC-001).
  function botHistoryScope(res: express.Response): { ownerUid: string; includeLegacy: boolean; isOwnerWeb: boolean } | null {
    const authUser = res.locals.authUser as AuthLocals | undefined;
    if (!authUser) return null;
    if (authUser.actor === 'user' && authUser.role === 'owner') {
      return { ownerUid: authUser.uid, includeLegacy: true, isOwnerWeb: true };
    }
    if (authUser.actor === 'personal_key') {
      return { ownerUid: authUser.uid, includeLegacy: false, isOwnerWeb: false };
    }
    if (authUser.actor === 'service_key') {
      return { ownerUid: authUser.voiceUid || authUser.uid, includeLegacy: false, isOwnerWeb: false };
    }
    return null;
  }

  app.get('/api/bot/history', asyncRoute(async (req, res) => {
    const scope = botHistoryScope(res);
    if (!scope) {
      res.status(403).json({ error: 'Owner Google Sign-In or API key required.' });
      return;
    }
    try {
      // Only owner Google Sign-In may trigger forced cleanup (SEC-001)
      const forceCleanup = scope.isOwnerWeb && (req.query.cleanup === '1' || req.query.cleanup === 'true');
      const snapshot = await getBotArchiveSnapshot({
        forceCleanup,
        ownerUid: scope.ownerUid,
        includeLegacy: scope.includeLegacy,
        scopedView: !scope.isOwnerWeb,
      });
      res.json(snapshot);
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  app.get('/api/bot/history/:id/audio', asyncRoute(async (req, res) => {
    const scope = botHistoryScope(res);
    if (!scope) {
      res.status(403).json({ error: 'Owner Google Sign-In or API key required.' });
      return;
    }
    const id = req.params.id;
    if (!isSafeBotRecordId(id)) {
      res.status(400).json({ error: 'Invalid bot recording ID.' });
      return;
    }
    try {
      const audio = await getBotAudioBuffer(id, scope);
      if (!audio) {
        res.status(404).json({ error: 'Bot audio file not found or already expired.' });
        return;
      }
      const isDownload = req.query.download === '1' || req.query.download === 'true';
      res.setHeader('Content-Type', audio.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${audio.filename}"`,
      );
      res.send(audio.buffer);
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  app.delete('/api/bot/history/:id', asyncRoute(async (req, res) => {
    const scope = botHistoryScope(res);
    if (!scope) {
      res.status(403).json({ error: 'Owner Google Sign-In or API key required.' });
      return;
    }
    const id = req.params.id;
    if (!isSafeBotRecordId(id)) {
      res.status(400).json({ error: 'Invalid bot recording ID.' });
      return;
    }
    try {
      const deleted = await deleteBotRecord(id, scope);
      res.json({ deleted, id });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  app.delete('/api/bot/history', asyncRoute(async (_req, res) => {
    const authUser = res.locals.authUser as { actor?: string; role?: string } | undefined;
    if (authUser?.actor !== 'user' || authUser.role !== 'owner') {
      res.status(403).json({ error: 'Owner Google Sign-In required.' });
      return;
    }
    try {
      const deletedCount = await clearAllBotRecords();
      res.json({ deletedCount });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  app.post('/api/bot/usage/reset', asyncRoute(async (_req, res) => {
    const authUser = res.locals.authUser as { actor?: string; role?: string } | undefined;
    if (authUser?.actor !== 'user' || authUser.role !== 'owner') {
      res.status(403).json({ error: 'Owner Google Sign-In required.' });
      return;
    }
    try {
      const usage = await resetBotUsageLedger();
      res.json({ usage });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 0b. Streamable HTTP MCP Server Endpoint for OpenBot & MCP-compatible AI agents
  app.get('/mcp', (_req, res) => {
    res.setHeader('Allow', 'POST, DELETE');
    res.status(405).json({ error: 'Method Not Allowed. Use POST for Streamable HTTP MCP requests.' });
  });

  app.delete('/mcp', asyncRoute(async (req, res) => {
    const ip = clientIpFromRequest(req);
    const preAuthBlock = preAuthGuard.checkIncoming(ip);
    if (preAuthBlock) {
      res.setHeader('Retry-After', String(preAuthBlock.retryAfterSec));
      res.status(preAuthBlock.status).json({ code: preAuthBlock.code, error: preAuthBlock.error });
      return;
    }

    const keyAuth = await authenticateApiKeyRequest(req.headers, {
      apiKeys: apiKeyStore,
      roleOfEmail,
      ip: req.ip,
    });
    if (!keyAuth.matched) {
      const failBlock = preAuthGuard.recordAuthFailure(ip);
      if (failBlock) {
        res.setHeader('Retry-After', String(failBlock.retryAfterSec));
        res.status(failBlock.status).json({ code: failBlock.code, error: failBlock.error });
        return;
      }
      res.status(401).json({ error: 'Unauthorized. Provide a valid API key.' });
      return;
    }
    if (!keyAuth.ok) {
      if (keyAuth.status === 401) {
        const failBlock = preAuthGuard.recordAuthFailure(ip);
        if (failBlock) {
          res.setHeader('Retry-After', String(failBlock.retryAfterSec));
          res.status(failBlock.status).json({ code: failBlock.code, error: failBlock.error });
          return;
        }
      }
      res.status(keyAuth.status).json({ code: keyAuth.code, error: keyAuth.error });
      return;
    }
    const botKey = `mcp:${keyAuth.identity.limiterKey}`;
    const generalCheck = botGeneralLimiter.check(botKey);
    if (!generalCheck.allowed) {
      res.setHeader('Retry-After', String(generalCheck.retryAfterSec));
      res.status(429).json({
        code: 'RATE_LIMITED',
        error: `Rate limit exceeded. Retry after ${generalCheck.retryAfterSec}s.`,
      });
      return;
    }
    const keyLegal = await checkApiKeyLegalAcceptance(keyAuth.identity, legalStore);
    if (!keyLegal.allowed) {
      res.status(keyLegal.status).json({
        code: keyLegal.code,
        error: keyLegal.error,
        legal: keyLegal.legal,
      });
      return;
    }
    res.status(204).end();
  }));

  app.post('/mcp', asyncRoute(async (req, res) => {
    const ip = clientIpFromRequest(req);
    const preAuthBlock = preAuthGuard.checkIncoming(ip);
    if (preAuthBlock) {
      res.setHeader('Retry-After', String(preAuthBlock.retryAfterSec));
      res.status(preAuthBlock.status).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32029,
          message: preAuthBlock.error,
          data: { code: preAuthBlock.code },
        },
      });
      return;
    }

    const keyAuth = await authenticateApiKeyRequest(req.headers, {
      apiKeys: apiKeyStore,
      roleOfEmail,
      ip: req.ip,
    });
    if (!keyAuth.matched) {
      const failBlock = preAuthGuard.recordAuthFailure(ip);
      if (failBlock) {
        res.setHeader('Retry-After', String(failBlock.retryAfterSec));
        res.status(failBlock.status).json({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32029,
            message: failBlock.error,
            data: { code: failBlock.code },
          },
        });
        return;
      }
      res.status(401).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'Unauthorized. Provide a valid API key via Authorization: Bearer <key> or X-Api-Key header.',
        },
      });
      return;
    }
    if (!keyAuth.ok) {
      if (keyAuth.status === 401) {
        const failBlock = preAuthGuard.recordAuthFailure(ip);
        if (failBlock) {
          res.setHeader('Retry-After', String(failBlock.retryAfterSec));
          res.status(failBlock.status).json({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32029,
              message: failBlock.error,
              data: { code: failBlock.code },
            },
          });
          return;
        }
      }
      res.status(keyAuth.status).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: keyAuth.status === 400 ? -32602 : -32001,
          message: keyAuth.error,
          data: { code: keyAuth.code },
        },
      });
      return;
    }

    const identity: ResolvedApiKeyIdentity = keyAuth.identity;
    // SEC-008: Personal API keys must accept current Terms/Privacy before using /mcp (service keys exempt)
    const mcpLegal = await checkApiKeyLegalAcceptance(identity, legalStore);
    if (!mcpLegal.allowed) {
      res.status(mcpLegal.status).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32003,
          message: mcpLegal.error,
          data: { code: mcpLegal.code, legal: mcpLegal.legal },
        },
      });
      return;
    }
    const botKey = `mcp:${identity.limiterKey}`;

    const historyScope = mcpHistoryScope(identity);

    const result = await handleMcpJsonRpc(req.body, {
      generateSpeech: async (input) => {
        const paidCheck = botPaidLimiter.check(botKey);
        if (!paidCheck.allowed) {
          throw new Error(`Synthesis rate limit reached. Retry after ${paidCheck.retryAfterSec}s.`);
        }
        const ctx = await buildBotSpeakContext(identity, input);
        const generated = await botService.speak(input, 'mcp', ctx);
        return {
          archiveId: generated.archiveId,
          audioBase64: generated.buffer.toString('base64'),
          mimeType: generated.mimeType,
          format: generated.format,
          durationSec: generated.durationSec,
          fileSizeBytes: generated.buffer.length,
          modelUsed: generated.modelUsed,
          voiceUsed: generated.voiceUsed,
          usage: generated.usage,
          reused: generated.reused,
          naturalVoice: generated.naturalVoice,
        };
      },
      autoDirectScript: async (input) => {
        const paidCheck = botPaidLimiter.check(botKey);
        if (!paidCheck.allowed) {
          throw new Error(`Synthesis rate limit reached. Retry after ${paidCheck.retryAfterSec}s.`);
        }
        const ctx = await buildBotDirectContext(identity);
        return botService.direct(input, 'mcp', ctx);
      },
      listCustomVoices: async () => {
        const voiceUid =
          identity.actor === 'bot'
            ? await resolveBotOwnerUid()
            : identity.actor === 'service_key'
              ? identity.voiceUid || identity.uid
              : identity.uid;
        const allowLegacy =
          identity.actor === 'bot' || (identity.actor === 'personal_key' && identity.role === 'owner');
        const voices = await fetchProjectCustomVoices();
        const out = [];
        for (const v of voices) {
          const rec = await getVoice(v.voiceRef);
          if (rec ? rec.ownerUid === voiceUid && !rec.deletedAtMs : allowLegacy) out.push(v);
        }
        return out;
      },
      listRecentSpeech: async (limit) => {
        const snapshot = await getBotArchiveSnapshot({
          ownerUid: historyScope.ownerUid,
          includeLegacy: historyScope.includeLegacy,
          limit: Math.min(200, Math.max(limit * 2, 40)),
          scopedView: true,
        });
        return snapshot.records.slice(0, limit).map((rec) => ({
          archiveId: rec.id,
          createdAt: new Date(rec.createdAtMs).toISOString(),
          durationSec: Number(rec.durationSec.toFixed(2)),
          format: rec.format,
          voiceUsed: rec.voiceUsed,
          textPreview: rec.textPreview.slice(0, 60),
          sizeBytes: rec.fileSizeBytes,
        }));
      },
      getSpeech: async (archiveId) => {
        const audio = await getBotAudioBuffer(archiveId, historyScope);
        if (!audio) return null;
        return {
          archiveId,
          audioBase64: audio.buffer.toString('base64'),
          mimeType: audio.mimeType,
          format: audio.format,
          fileSizeBytes: audio.buffer.length,
        };
      },
    }, {
      checkGeneralRateLimit: (cost) => botGeneralLimiter.check(botKey, undefined, cost),
    });

    if (result.retryAfterSec) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
    }
    if (result.status === 202 || result.body === null) {
      res.status(202).end();
      return;
    }
    res.status(result.status).json(result.body);
  }));

  // 1. Speech Generation Endpoint
  app.post('/api/tts/speak', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const validated = validateSpeakRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const data = validated.data;

    try {
      await assertVoicesAllowed(collectVoiceRefs(data), await actorFrom(res));
    } catch (err) {
      if (err instanceof VoiceNotAllowedError) {
        sendVoiceNotAllowed(res, err);
        return;
      }
      throw err;
    }

    const totalChars = data.segments.reduce((acc, seg) => acc + seg.text.length, 0);
    // Style text is sent to Gemini too, so it is billed and counts toward maxChars
    const billedChars = billableChars(data);
    const payer = await billingActorFrom(res);
    try {
      const quote = await quoteFor(payer, 'speak', data.model, billedChars, (t) => quoteSpeak(t, data.model, billedChars));
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, payer, quote, async () => {
        let finalWav: Buffer;
        let durationSec: number;
        let totalInputTokens = 0;
        let totalOutputTokens = 0;
        // Where each segment sits in the final audio (for subtitles); unknown for one dual-speaker call
        let segmentTimes: StitchedSegmentTime[] | undefined;

        if (data.mode === 'dual') {
          const resDual = await synthesizeDualCall(data);
          finalWav = resDual.wav;
          totalInputTokens = resDual.inputTokens;
          totalOutputTokens = resDual.outputTokens;
          durationSec = getWavDurationSeconds(finalWav);
        } else if (data.segments.length === 1) {
          const seg = data.segments[0];
          const style = buildStyleDirective({
            emotion: seg.emotion,
            customStyle: seg.customStyle || data.globalStyle,
            language: data.language,
            speed: seg.speed || data.globalSpeed,
            ultraHuman: data.ultraHuman,
          });
          const resSingle = await synthesizeSingleCall({
            model: data.model,
            voiceRef: data.voiceRef,
            text: seg.text,
            style,
          });
          totalInputTokens = resSingle.inputTokens;
          totalOutputTokens = resSingle.outputTokens;
          const stitched = stitchWavClips([{ wav: resSingle.wav }], { trimSilence: true });
          finalWav = stitched.wav;
          durationSec = stitched.durationSec;
          segmentTimes = stitched.segments;
        } else {
          // Multi-segment timeline: synthesize each segment with its individual emotion/speed and stitch with exact pause padding
          const clips: Array<{ wav: Buffer; pauseAfterMs: number }> = [];
          for (const seg of data.segments) {
            const style = buildStyleDirective({
              emotion: seg.emotion,
              customStyle: seg.customStyle || data.globalStyle,
              language: data.language,
              speed: seg.speed || data.globalSpeed,
              ultraHuman: data.ultraHuman,
            });
            const resSeg = await synthesizeSingleCall({
              model: data.model,
              voiceRef: data.voiceRef,
              text: seg.text,
              style,
            });
            totalInputTokens += resSeg.inputTokens;
            totalOutputTokens += resSeg.outputTokens;
            clips.push({ wav: resSeg.wav, pauseAfterMs: seg.pauseAfterMs });
          }
          // Trim each clip's edge silence so the gaps are only the pauses the user asked for
          const stitched = stitchWavClips(clips, { trimSilence: true });
          finalWav = stitched.wav;
          durationSec = stitched.durationSec;
          segmentTimes = stitched.segments;
        }

        const usage = estimateUsageCost({
          model: data.model,
          action: 'generate',
          inputTokens: totalInputTokens || undefined,
          outputTokens: totalOutputTokens || undefined,
          fallbackTextLength: totalChars,
          fallbackDurationSec: durationSec,
        });
        return { finalWav, durationSec, usage, segmentTimes };
      });
      const { finalWav, durationSec, usage, segmentTimes } = billed.result;

      // Server-written cloud history (spec §5.11): only for signed-in users who asked for it
      let cloud: SpeakResponsePayload['cloud'] | null = null;
      const authUser = res.locals.authUser as { uid: string; actor: 'user' | 'bot' };
      if (data.saveToHistory && authUser.actor === 'user') {
        try {
          cloud = await saveUserRecording({
            uid: authUser.uid,
            meta: data.saveToHistory,
            payload: data,
            wav: finalWav,
            durationSec,
            usage,
            segmentTimes,
          });
        } catch (err) {
          console.error('[history] Could not save recording:', err instanceof Error ? err.message : err);
        }
      }

      res.json({
        audioBase64: finalWav.toString('base64'),
        mimeType: 'audio/wav',
        durationSec,
        fileSizeBytes: finalWav.length,
        modelUsed: data.model,
        usage,
        credits: { charged: billed.charged, balance: billed.balance },
        ...(segmentTimes ? { segmentTimes } : {}),
        ...(cloud ? { cloud } : {}),
      });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 2. "เพิ่มเสียงธรรมชาติ": add vocal tags and short pauses inside each user segment (no splitting, same words)
  app.post('/api/tts/naturalize', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const validated = validateNaturalizeRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const { segments: inputSegments, language } = validated.data;
    const totalChars = naturalizeBillableChars(inputSegments);

    const payer = await billingActorFrom(res);
    try {
      const quote = await quoteFor(payer, 'direct', 'gemini-4-hydrogen', totalChars, (t) => quoteDirect(t, totalChars));
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, payer, quote, async () => {
        const { segments, unchanged, usage } = await runNaturalize({ segments: inputSegments, language });
        return { segments, unchanged, usage };
      });
      res.json({ ...billed.result, credits: { charged: billed.charged, balance: billed.balance } });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 3. Microphone Audio Transcription via gemini-3.5-transcribe (requires v1beta)
  app.post('/api/tts/transcribe', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const { audioBase64, mimeType, language, durationSec } = req.body ?? {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Audio recording data is required.' });
      return;
    }

    const cleanMime =
      typeof mimeType === 'string' && mimeType.trim()
        ? mimeType.split(';')[0].trim()
        : 'audio/webm';

    const langInfo = SUPPORTED_LANGUAGES.find((l) => l.code === language);
    const prompt =
      langInfo && langInfo.code !== 'auto'
        ? `Transcribe this audio accurately in ${langInfo.labelEn}. Return only the spoken text without timestamps or extra commentary.`
        : 'Transcribe this audio accurately in the exact spoken language. Return only the spoken text without timestamps or extra commentary.';

    const payer = await billingActorFrom(res);
    const audioBuf = Buffer.from(audioBase64, 'base64');
    const audioBytes = audioBuf.length;
    const pricingSnapshot = await configStore.getPricing();
    // SEC-005: Measure actual audio duration server-side (WAV header, MP3/OGG/MP4/WebM container
    // incl. WebM Cluster+Block walk, Gemini countTokens fallback at 32 tokens/sec, or conservative
    // upper-bound byte estimate if all measurements fail).
    const measured = await measureAudioDuration(audioBuf, cleanMime, {
      maxTranscribeSec: pricingSnapshot.maxTranscribeSec,
      countAudioTokens: async () => {
        const { ttsAi } = getClients();
        const counted = await ttsAi.models.countTokens({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [{ inlineData: { mimeType: cleanMime, data: audioBase64 } }],
          },
        });
        return typeof counted.totalTokens === 'number' ? counted.totalTokens : null;
      },
    });
    if (!measured.ok) {
      res.status(400).json({ code: measured.code, error: measured.error });
      return;
    }
    if (measured.source === 'byte_estimate') {
      console.warn(
        `[transcribe] Audio duration fallback estimate used (mime=${cleanMime}, bytes=${audioBytes}, estimatedSec=${Math.round(measured.durationSec)})`,
      );
    }
    try {
      const declaredSec = Number(durationSec);
      const safeDeclared = Number.isFinite(declaredSec) && declaredSec > 0 ? declaredSec : 0;
      const billedSec = Math.max(measured.durationSec, safeDeclared);
      const quote = await quoteFor(payer, 'transcribe', 'gemini-3.5-transcribe', audioBytes, (t) =>
        quoteTranscribe(t, billedSec, 0).credits,
      );
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, payer, quote, async () => {
        const { ttsAi } = getClients();
        const response = await ttsAi.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: audioBase64,
                },
              },
              { text: prompt },
            ],
          },
        });

        const transcribeText = (response.text ?? '').trim();
        const transcribeUsage = estimateUsageCost({
          model: 'gemini-3.5-transcribe',
          action: 'transcribe',
          inputTokens: response.usageMetadata?.promptTokenCount,
          outputTokens: response.usageMetadata?.candidatesTokenCount,
          fallbackTextLength: Math.max(20, transcribeText.length * 2),
          fallbackDurationSec: 3,
        });

        return { text: transcribeText, usage: transcribeUsage };
      });
      res.json({ ...billed.result, credits: { charged: billed.charged, balance: billed.balance } });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 4. Gemini Voices API (v1beta) — List project custom/cloned voices
  app.get('/api/voices', asyncRoute(async (_req, res) => {
    const actor = await actorFrom(res);
    const primaryOwnerUid = actor.role === 'owner' ? await resolveBotOwnerUid().catch(() => '') : '';
    const mine = new Set((await listVoicesOwnedBy(actor.uid)).map((v) => v.voiceRef));
    const visible = async (ref: string) =>
      mine.has(ref) || (actor.role === 'owner' && (await getVoice(ref)) === null);
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    try {
      const url = 'https://generativelanguage.googleapis.com/v1beta/voices';
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          'x-goog-api-key': process.env.GEMINI_API_KEY,
          'User-Agent': USER_AGENT,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const errMsg = data?.error?.message || `Voices API returned HTTP ${resp.status}`;
        res.status(resp.status).json({ error: errMsg });
        return;
      }

      const rawVoices = Array.isArray(data?.voices) ? data.voices : [];
      const customVoices = rawVoices
        .filter((v: Record<string, unknown>) => {
          const id = String(v.name ?? v.id ?? '');
          const type = String(v.type ?? v.voiceType ?? '').toLowerCase();
          return (
            isCustomVoiceId(id) ||
            id.includes('voices/voice_') ||
            type.includes('prompted') ||
            type.includes('replicated')
          );
        })
        .map((v: Record<string, unknown>) => {
          const rawId = String(v.id ?? v.name ?? '').replace(/^voices\//, '');
          const typeStr = String(v.type ?? v.voiceType ?? '').toLowerCase();
          return {
            voiceRef: rawId,
            name: String(v.displayName ?? v.display_name ?? rawId),
            kind: typeStr.includes('prompted') ? 'designed' : 'replicated',
            description: String(v.description ?? ''),
          };
        });

      const ownVoices = [];
      for (const v of customVoices) {
        if (!(await visible(v.voiceRef))) continue;
        ownVoices.push(v);
        // Legacy voices (cloned before the registry existed) become the PRIMARY owner's on first
        // listing — create-only, so a registration that exists is never overwritten
        if (actor.role === 'owner' && !mine.has(v.voiceRef) && actor.uid === primaryOwnerUid) {
          await claimVoiceIfUnregistered({
            voiceRef: v.voiceRef,
            ownerUid: actor.uid,
            kind: v.kind === 'designed' ? 'designed' : 'replicated',
            displayName: String(v.name).slice(0, 160),
            createdAtMs: Date.now(),
          }).catch((err) => console.error('[voices] Could not register legacy voice:', err));
        }
      }
      res.json({ voices: ownVoices, rawCount: ownVoices.length });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 4a. Delete one of the caller's own custom voices (Gemini + registry; consent evidence is kept)
  // Free cached voice previews (spec §5.4.3): synthesized once, stored server-only, shared.
  const memoryPreviews = new Map<string, Buffer>();
  const catalogVoiceResolver = createCatalogVoiceResolver({
    fetchPage: async (languageCode, pageToken) => {
      const params = new URLSearchParams({ type: 'prebuilt', page_size: '50', language_code: languageCode });
      if (pageToken) params.set('page_token', pageToken);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/voices?${params.toString()}`, {
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'User-Agent': USER_AGENT },
      });
      const json = (await r.json().catch(() => ({}))) as Record<string, any>;
      if (!r.ok) throw new Error(String(json?.error?.message || `Voices catalog API returned HTTP ${r.status}`));
      return {
        voices: Array.isArray(json.voices) ? json.voices : [],
        nextPageToken: json.next_page_token || json.nextPageToken || undefined,
      };
    },
  });
  app.get('/api/voices/preview', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const voiceRef = typeof req.query.voiceRef === 'string' ? req.query.voiceRef.trim() : '';
    const langCode = typeof req.query.language === 'string' ? req.query.language : 'th';
    const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === langCode) ?? SUPPORTED_LANGUAGES[0];
    const prebuilt = PREBUILT_GEMINI_VOICES.find((v) => v.voiceRef === voiceRef);
    const actor = await actorFrom(res);

    let objectPath: string;
    let gender: VoiceEntry['gender'];
    try {
      if (prebuilt) {
        gender = prebuilt.gender; // from the catalog, never from the client
        objectPath = previewObjectPath(voiceRef, langObj.code, gender);
      } else if (!isCustomVoiceId(voiceRef)) {
        // Extended Gemini catalog voice (2,000+): must exist in Google's catalog; gender from Google.
        const hint = typeof req.query.voiceLanguage === 'string' ? req.query.voiceLanguage.trim() : '';
        const info = await catalogVoiceResolver.resolve(voiceRef, hint);
        if (!info) {
          res.status(400).json({ error: 'Unknown voice.' });
          return;
        }
        gender = info.gender;
        objectPath = previewObjectPath(voiceRef, langObj.code, gender);
      } else {
        await assertVoicesAllowed([voiceRef], actor);
        const g = req.query.gender;
        gender = g === 'male' || g === 'female' ? g : 'neutral';
        objectPath = previewObjectPath(voiceRef, langObj.code, gender, actor.uid);
      }
    } catch (err) {
      if (err instanceof VoiceNotAllowedError) {
        sendVoiceNotAllowed(res, err);
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid preview request.' });
      return;
    }

    const bucket = getAdminServices()?.bucket ?? null;
    const previewModel = 'gemini-3.8-flash-lite-tts';
    try {
      const result = await getOrCreatePreview(
        {
          read: async (p) => {
            if (!bucket) return memoryPreviews.get(p) ?? null;
            const file = bucket.file(p);
            const [exists] = await file.exists();
            return exists ? (await file.download())[0] : null;
          },
          write: async (p, wav) => {
            if (!bucket) {
              memoryPreviews.set(p, wav);
              return;
            }
            await bucket.file(p).save(wav, { resumable: false, contentType: 'audio/wav' });
          },
          synth: async (ref, text) => {
            const style = buildStyleDirective({
              emotion: 'natural',
              customStyle: '',
              language: langObj.code,
              speed: 1,
              ultraHuman: false,
            });
            const r = await synthesizeSingleCall({ model: previewModel, voiceRef: ref, text, style });
            const usage = estimateUsageCost({
              model: previewModel,
              action: 'preview',
              inputTokens: r.inputTokens || undefined,
              outputTokens: r.outputTokens || undefined,
              fallbackTextLength: text.length,
              fallbackDurationSec: getWavDurationSeconds(r.wav),
            });
            return { wav: r.wav, usage };
          },
        },
        objectPath,
        voiceRef,
        getVoicePreviewSample(langObj.code, gender),
      );
      if (result.usage) {
        creditStore
          .recordUsage({
            uid: actor.uid,
            role: actor.role,
            feature: 'speak',
            model: previewModel,
            credits: 0,
            costThb: result.usage.estimatedCostThb,
          })
          .catch((err) => console.error('[previews] Could not record usage:', err instanceof Error ? err.message : err));
      }
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.type('audio/wav').send(result.wav);
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  app.delete('/api/voices/:voiceRef', asyncRoute(async (req, res) => {
    const voiceRef = String(req.params.voiceRef ?? '');
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(voiceRef) || !isCustomVoiceId(voiceRef)) {
      res.status(400).json({ error: 'Invalid voice id.' });
      return;
    }
    const actor = await actorFrom(res);
    const rec = await getVoice(voiceRef);
    const allowed = rec ? rec.ownerUid === actor.uid && !rec.deletedAtMs : actor.role === 'owner';
    if (!allowed) {
      sendVoiceNotAllowed(res, new VoiceNotAllowedError(voiceRef));
      return;
    }
    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/voices/${voiceRef}`, {
        method: 'DELETE',
        headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'User-Agent': USER_AGENT },
      });
      if (!resp.ok && resp.status !== 404) {
        const data = await resp.json().catch(() => ({}));
        res.status(resp.status).json({ error: data?.error?.message || `Voice delete failed (HTTP ${resp.status})` });
        return;
      }
      const previewBucket = getAdminServices()?.bucket;
      if (previewBucket && /^[a-zA-Z0-9_-]{1,128}$/.test(actor.uid)) {
        await previewBucket
          .deleteFiles({ prefix: `voice-previews/custom/${actor.uid}/${voiceRef}_` })
          .catch((err) => console.error('[previews] Could not delete previews:', err instanceof Error ? err.message : err));
      }
      if (rec) {
        await markVoiceDeleted(voiceRef);
      } else {
        const now = Date.now();
        await registerVoice({
          voiceRef,
          ownerUid: actor.uid,
          kind: 'replicated',
          displayName: '',
          createdAtMs: now,
          deletedAtMs: now,
          purgeAfterMs: computePurgeAfterMs(now),
        });
      }
      res.json({ deleted: true, voiceRef });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 4b. Gemini Voices API (v1beta) — Server-side filtered 2,000+ prebuilt catalog
  app.get('/api/voices/catalog', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.json({
        voices: [],
        nextPageToken: null,
        source: 'classic',
        fallback: true,
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const genderParam = typeof req.query.gender === 'string' ? req.query.gender.trim().toLowerCase() : '';
    const langParam = typeof req.query.language_code === 'string' ? req.query.language_code.trim() : '';
    const pitchParam = typeof req.query.pitch === 'string' ? req.query.pitch.trim().toLowerCase() : '';
    const contextParam = typeof req.query.context === 'string' ? req.query.context.trim() : '';
    const searchParam = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const pageToken = typeof req.query.page_token === 'string' ? req.query.page_token.trim() : '';
    const parsedPageSize = Number(req.query.page_size);
    const pageSize = Number.isFinite(parsedPageSize)
      ? Math.max(1, Math.min(50, Math.round(parsedPageSize)))
      : 20;

    // Map studio use-cases to official Gemini v1beta Voices API `context` categories
    const API_CONTEXT_MAP: Record<string, { apiContext: string; hintSearch?: string }> = {
      Conversational: { apiContext: 'Conversational / Edu' },
      Education: { apiContext: 'Conversational / Edu', hintSearch: 'Tutor' },
      Podcast: { apiContext: 'Content & Media', hintSearch: 'Podcast' },
      Audiobook: { apiContext: 'Content & Media', hintSearch: 'Narrator' },
      News: { apiContext: 'Content & Media', hintSearch: 'News' },
      Commercial: { apiContext: 'Growth & Marketing' },
      Gaming: { apiContext: 'Entertainment & Gaming' },
      Meditation: { apiContext: 'Wellness & Culture' },
    };

    const params = new URLSearchParams();
    params.set('type', 'prebuilt');
    params.set('page_size', String(pageSize));
    if (genderParam && genderParam !== 'all') params.append('gender', genderParam);
    if (langParam && langParam !== 'all') params.append('language_code', langParam);
    if (pitchParam && pitchParam !== 'all') params.append('pitch', pitchParam);

    const mappedCtx = contextParam && contextParam !== 'all' ? API_CONTEXT_MAP[contextParam] : undefined;
    if (mappedCtx) {
      params.append('context', mappedCtx.apiContext);
      if (!searchParam && mappedCtx.hintSearch) {
        params.set('search', mappedCtx.hintSearch);
      }
    }
    if (searchParam) params.set('search', searchParam);
    if (pageToken) params.set('page_token', pageToken);

    try {
      const fetchVoicesPage = async (queryParams: URLSearchParams) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/voices?${queryParams.toString()}`;
        const r = await fetch(url, {
          method: 'GET',
          headers: {
            'x-goog-api-key': process.env.GEMINI_API_KEY!,
            'User-Agent': USER_AGENT,
          },
        });
        const json = await r.json().catch(() => ({}));
        return { ok: r.ok, status: r.status, data: json };
      };

      let result = await fetchVoicesPage(params);

      // If narrowed by hintSearch (e.g. Podcast/News + specific language) yielded 0, broaden to the parent API context
      if (
        result.ok &&
        (!Array.isArray(result.data?.voices) || result.data.voices.length === 0) &&
        mappedCtx?.hintSearch &&
        !searchParam &&
        !pageToken
      ) {
        params.delete('search');
        result = await fetchVoicesPage(params);
      }

      if (!result.ok) {
        const mapped = mapUpstreamHttpStatus(
          result.status,
          String(result.data?.error?.message || `Voices catalog API returned HTTP ${result.status}`),
          'voices/catalog',
        );
        res.json({
          voices: [],
          nextPageToken: null,
          source: 'classic',
          fallback: true,
          code: mapped.code,
          error: mapped.message,
        });
        return;
      }

      const data = result.data;
      const rawVoices = Array.isArray(data?.voices) ? data.voices : [];
      const pitchLabelTh: Record<'low' | 'medium' | 'high', string> = {
        low: 'โทนต่ำ',
        medium: 'โทนกลาง',
        high: 'โทนสูง',
      };
      const pitchLabelEn: Record<'low' | 'medium' | 'high', string> = {
        low: 'Low pitch',
        medium: 'Medium pitch',
        high: 'High pitch',
      };

      const mapped: VoiceEntry[] = rawVoices
        .map((v: Record<string, unknown>): VoiceEntry | null => {
          const rawId = String(v.id ?? v.name ?? '').replace(/^voices\//, '').trim();
          if (!rawId) return null;

          const displayName = String(v.display_name ?? v.displayName ?? rawId).trim() || rawId;
          const normalizedGender = normalizeGender(v.gender);
          const gender =
            normalizedGender !== 'neutral'
              ? normalizedGender
              : genderParam === 'female' || genderParam === 'male'
                ? genderParam
                : 'neutral';
          const pitch =
            normalizePitch(v.pitch) ??
            (pitchParam === 'low' || pitchParam === 'medium' || pitchParam === 'high'
              ? pitchParam
              : undefined);
          const rawLang =
            v.language_code ??
            v.languageCode ??
            (Array.isArray(v.language_codes) ? v.language_codes[0] : undefined) ??
            (Array.isArray(v.languageCodes) ? v.languageCodes[0] : undefined);
          const languageCode = String(
            rawLang ?? (langParam && langParam !== 'all' ? langParam : 'multilingual'),
          );
          const accent = typeof v.accent === 'string' && v.accent.trim() ? v.accent.trim() : undefined;
          const persona = typeof v.persona === 'string' && v.persona.trim() ? v.persona.trim() : undefined;
          const rawContextText = [
            v.context,
            v.contexts,
            persona,
            v.use_cases,
            v.useCases,
          ].flat();
          const parsedContexts = normalizeContexts(rawContextText);
          if (
            contextParam &&
            contextParam !== 'all' &&
            !parsedContexts.includes(contextParam as never)
          ) {
            parsedContexts.unshift(contextParam as never);
          }
          const desc = String(v.description ?? '').trim();

          const shortPersona = persona ? persona.split('/')[0].trim() : undefined;
          const traitPartsEn = [accent, shortPersona ?? (pitch ? pitchLabelEn[pitch] : undefined)].filter(
            Boolean,
          );
          const traitPartsTh = [accent, shortPersona ?? (pitch ? pitchLabelTh[pitch] : undefined)].filter(
            Boolean,
          );

          return {
            id: `ext-${rawId}`,
            name: displayName,
            kind: 'prebuilt',
            voiceRef: rawId,
            gender,
            pitch,
            languageCode,
            accent,
            contexts: parsedContexts,
            fromExtendedCatalog: true,
            traitEn: traitPartsEn.join(' · ') || 'Gemini Catalog',
            traitTh: traitPartsTh.join(' · ') || 'คลังเสียง Gemini',
            descriptionEn:
              desc ||
              `Gemini 3.8 prebuilt voice (${languageCode}${accent ? `, ${accent}` : ''}).`,
            descriptionTh:
              desc ||
              `เสียงจากคลัง Gemini 3.8 (${languageCode}${accent ? `, ${accent}` : ''})`,
          };
        })
        .filter((v: VoiceEntry | null): v is VoiceEntry => v !== null);

      const nextToken =
        typeof data?.nextPageToken === 'string' && data.nextPageToken
          ? data.nextPageToken
          : typeof data?.next_page_token === 'string' && data.next_page_token
            ? data.next_page_token
            : null;

      res.json({
        voices: mapped,
        nextPageToken: nextToken,
        source: 'api',
        fallback: false,
      });
    } catch (err) {
      const { message } = extractApiErrorMessage(err);
      res.json({
        voices: [],
        nextPageToken: null,
        source: 'classic',
        fallback: true,
        error: message,
      });
    }
  }));

  // 5. Gemini Voices API (v1beta) — Replicate (Clone) a Voice with source_audio + consent_audio
  app.post('/api/voices/replicate', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const parsed = validateVoiceReplicatePayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const {
      displayName,
      sourceAudioBase64,
      sourceMimeType,
      consentAudioBase64,
      consentMimeType,
      store,
      acceptedVoiceCloneVersion,
    } = parsed.data;

    const actor = await actorFrom(res);
    // BL-040: Human users must accept the current voice-cloning consent version before cloning
    const rawAuth = res.locals.authUser as { actor?: 'user' | 'bot' } | undefined;
    if (rawAuth?.actor === 'user') {
      const legalRec = await legalStore.get(actor.uid);
      if (!isVoiceCloneConsentAccepted(legalRec)) {
        if (acceptedVoiceCloneVersion === VOICE_CLONE_CONSENT_VERSION) {
          await legalStore.acceptVoiceClone(actor.uid, VOICE_CLONE_CONSENT_VERSION);
        } else {
          res.status(403).json({
            code: 'VOICE_CLONE_CONSENT_REQUIRED',
            requiredVersion: VOICE_CLONE_CONSENT_VERSION,
            error: 'Please accept the current voice-cloning consent terms before cloning a voice.',
          });
          return;
        }
      }
    }
    if (!(await hasVoiceSlot(res, actor))) return;

    const payer = await billingActorFrom(res);
    try {
      const quote = await quoteFor(payer, 'clone', 'gemini-3.8-flash-tts', 1, (t) => quoteVoiceCreation(t, 'clone'));
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, payer, quote, async () => {
        const url = 'https://generativelanguage.googleapis.com/v1beta/voices';
        const payload = buildReplicateVoiceBody({
          displayName,
          sourceAudioBase64,
          sourceMimeType,
          consentAudioBase64,
          consentMimeType,
          store,
        });

        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
            'User-Agent': USER_AGENT,
          },
          body: JSON.stringify(payload),
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const errMsg = [
            data?.error?.message || `Voice replication failed (HTTP ${resp.status})`,
            // Log-only: verification failures may carry a more specific reason here.
            data?.error?.details ? `details=${JSON.stringify(data.error.details)}` : '',
          ].filter(Boolean).join(' ');
          throw new UpstreamHttpError(resp.status, String(errMsg), 'voices/replicate');
        }

        const voiceRef = extractVoiceRef(data);
        if (!voiceRef) {
          throw new UpstreamHttpError(502, 'Voices API response had no id or key', 'voices/replicate');
        }
        const finalName = String(data.display_name ?? data.displayName ?? data.voice?.display_name ?? displayName);
        let consentStoragePath: string;
        try {
          consentStoragePath = await storeConsentAudio(actor.uid, voiceRef, consentAudioBase64, consentMimeType);
        } catch (consentErr) {
          await deleteGeminiVoice(voiceRef).catch((rbErr) =>
            console.error('[voices] rollback after consent storage failure failed:', rbErr),
          );
          throw consentErr;
        }
        const voiceLimit = voiceLimitFor(actor.role, process.env);
        await finalizeVoiceCreation(
          () =>
            registerVoiceWithLimit(
              {
                voiceRef,
                ownerUid: actor.uid,
                kind: 'replicated',
                displayName: finalName.slice(0, 160),
                createdAtMs: Date.now(),
                consentStoragePath,
              },
              voiceLimit,
            ),
          async () => {
            await deleteGeminiVoice(voiceRef);
            const bucket = getAdminServices()?.bucket;
            if (bucket && consentStoragePath) {
              await bucket.file(consentStoragePath).delete({ ignoreNotFound: true }).catch(() => undefined);
            }
          },
        );
        return { voiceRef, displayName: finalName, kind: 'replicated' as const };
      });
      res.json({ ...billed.result, credits: { charged: billed.charged, balance: billed.balance } });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // 6. Gemini Voices API (v1beta) — Prompted Voice Design
  app.post('/api/voices/design', asyncRoute(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const parsed = validateVoiceDesignPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const { displayName, prompt, sampleText, store } = parsed.data;

    const actor = await actorFrom(res);
    if (!(await hasVoiceSlot(res, actor))) return;

    const payer = await billingActorFrom(res);
    try {
      const quote = await quoteFor(payer, 'design', 'gemini-3.8-flash-tts', 1, (t) => quoteVoiceCreation(t, 'design'));
      const billed = await withCharge({ store: creditStore, apiKeys: apiKeyStore }, payer, quote, async () => {
        const url = 'https://generativelanguage.googleapis.com/v1beta/voices';
        const payload = buildDesignVoiceBody({ displayName, prompt, sampleText, store });

        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
            'User-Agent': USER_AGENT,
          },
          body: JSON.stringify(payload),
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const errMsg = data?.error?.message || `Voice design failed (HTTP ${resp.status})`;
          throw new UpstreamHttpError(resp.status, String(errMsg), 'voices/design');
        }

        const voiceRef = extractVoiceRef(data);
        if (!voiceRef) {
          throw new UpstreamHttpError(502, 'Voices API response had no id or key', 'voices/design');
        }
        const finalName = String(data.display_name ?? data.displayName ?? data.voice?.display_name ?? displayName.trim());
        const voiceLimit = voiceLimitFor(actor.role, process.env);
        await finalizeVoiceCreation(
          () =>
            registerVoiceWithLimit(
              {
                voiceRef,
                ownerUid: actor.uid,
                kind: 'designed',
                displayName: finalName.slice(0, 160),
                createdAtMs: Date.now(),
              },
              voiceLimit,
            ),
          async () => {
            await deleteGeminiVoice(voiceRef);
          },
        );
        return { voiceRef, displayName: finalName, kind: 'designed' as const };
      });
      res.json({ ...billed.result, credits: { charged: billed.charged, balance: billed.balance } });
    } catch (err) {
      if (sendBillingError(res, err)) return;
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  }));

  // Mount Vite middleware in dev or serve built assets in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(expressErrorHandler);

  startBotCleanupScheduler();
  startRetentionCleanupScheduler(executeRetentionCleanup);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VoxCraft Studio server listening on port ${PORT} (${process.env.APP_URL || `http://localhost:${PORT}`})`);
  });
}

startServer().catch((err) => {
  console.error('[startup]', err);
  process.exit(1);
});
