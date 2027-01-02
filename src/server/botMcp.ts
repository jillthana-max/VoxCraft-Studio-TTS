/**
 * Pure validation and Streamable HTTP MCP (JSON-RPC 2.0) protocol helpers
 * for external bot integrations (e.g. OpenBot Streamable HTTP MCP & Bot REST API).
 * Note: All relative imports keep explicit `.ts` extensions for Node.js v22 production runtime.
 */
import { EMOTION_PRESETS, PREBUILT_GEMINI_VOICES } from '../shared/catalog.ts';
import {
  ALL_NATURAL_VOICE_TAGS,
  billableTextChars,
  formatPauseTag,
  MAX_PAUSE_SEC,
  type NaturalVoiceTag,
} from '../shared/pauseTags.ts';
import type { GeminiTtsModelId, UsageCostSummary } from '../shared/types.ts';
import { firestoreDailyQuotaInfo, isFirestoreDailyQuotaError } from './firestoreQuota.ts';
import { isSafeBotRecordId } from './botArchiveUtils.ts';
import {
  NATURALIZE_MAX_SEGMENTS,
  validateNaturalizeRequest,
  validateNaturalVoiceTags,
  type NaturalVoiceTagsSource,
} from './naturalVoice.ts';

const VALID_MODELS = new Set<GeminiTtsModelId>([
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
]);

export interface NaturalVoiceStatus {
  applied: boolean;
  skippedReason?: 'disabled' | 'already_tagged' | 'unchanged' | 'failed';
  tags?: NaturalVoiceTag[];
  tagsSource?: NaturalVoiceTagsSource;
}

export interface BotSpeakInput {
  text: string;
  /** Original per-segment strings when input arrived as `segments` (directed separately when naturalVoice is enabled). */
  segments?: string[];
  voice: string;
  language: string;
  emotion: string;
  style: string;
  speed: number;
  model: GeminiTtsModelId;
  ultraHuman: boolean;
  /** Automatically add natural-voice tags & short pauses before synthesis (default true). */
  naturalVoice?: boolean;
  /** Allowed vocal tags for natural-voice directing (default all four; [] = pauses only). */
  naturalVoiceTags?: NaturalVoiceTag[];
  format: 'mp3' | 'wav';
  responseType: 'json' | 'audio';
  /** Skip reuse of an identical earlier result and generate a new take (charged normally). */
  forceNew: boolean;
}

export interface BotDirectInput {
  segments: string[];
  language: string;
  forceNew: boolean;
  naturalVoiceTags?: NaturalVoiceTag[];
}

const TRAILING_PAUSE_RE = /(?:\[\s*(?:พัก|pause)\s*\d+(?:\.\d+)?\s*(?:วิ(?:นาที)?|s(?:ec(?:ond)?s?)?)?\s*\])$/i;

function extractSegmentsList(rawSegments: unknown): string[] {
  if (!Array.isArray(rawSegments)) return [];
  const parts: string[] = [];
  for (const item of rawSegments) {
    if (typeof item === 'string') {
      const t = item.trim();
      if (t) parts.push(t);
      continue;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const t = typeof rec.text === 'string' ? rec.text.trim() : '';
      if (!t) continue;
      const pauseMs = Number(rec.pauseAfterMs);
      if (Number.isFinite(pauseMs) && pauseMs >= 100 && !TRAILING_PAUSE_RE.test(t)) {
        const sec = Math.min(MAX_PAUSE_SEC, Math.round((pauseMs / 1000) * 10) / 10);
        if (sec > 0) {
          parts.push(`${t} ${formatPauseTag(sec)}`);
          continue;
        }
      }
      parts.push(t);
    }
  }
  return parts;
}

/**
 * Extracts speakable text (and optional per-segment list) from `segments` (string[] or legacy
 * segment objects) or `text`. Defensively unwraps JSON strings pasted from `auto_direct_script`
 * output while leaving scripts that start with a pause tag (e.g. `[พัก 0.5 วิ] ...`) untouched.
 */
function extractSpeakContent(rawText: unknown, rawSegments: unknown): { text: string; segments?: string[] } {
  if (Array.isArray(rawSegments) && rawSegments.length > 0) {
    const segs = extractSegmentsList(rawSegments);
    if (segs.length > 0) return { text: segs.join('\n'), segments: segs };
  }
  if (typeof rawText === 'string') {
    const trimmed = rawText.trim();
    if (!trimmed) return { text: '' };
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const segs = extractSegmentsList(parsed);
          if (segs.length > 0) return { text: segs.join('\n'), segments: segs };
        } else if (parsed && typeof parsed === 'object') {
          const rec = parsed as Record<string, unknown>;
          if (typeof rec.text === 'string' && rec.text.trim()) {
            return { text: rec.text.trim() };
          }
          if (Array.isArray(rec.segments)) {
            const segs = extractSegmentsList(rec.segments);
            if (segs.length > 0) return { text: segs.join('\n'), segments: segs };
          }
        }
      } catch {
        // Not valid JSON (e.g. a script starting with "[พัก 0.5 วิ] ...") — treat as plain text.
      }
    }
    return { text: trimmed };
  }
  return { text: '' };
}

/** Characters billed for a bot speak request: pauses at 10 chars/sec (max 3s/tag) + style length (matches web app). */
export function botSpeakBillableChars(input: Pick<BotSpeakInput, 'text' | 'style'>): number {
  return billableTextChars(input.text) + input.style.length;
}

export function validateBotDirectPayload(
  raw: unknown,
): { ok: true; data: BotDirectInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const language =
    typeof obj.language === 'string' && obj.language.trim()
      ? obj.language.trim().slice(0, 16)
      : 'th';
  const forceNew = obj.forceNew === true;

  let segments: string[];
  if (obj.segments !== undefined) {
    const validated = validateNaturalizeRequest({ segments: obj.segments, language });
    if (!validated.ok) return validated;
    segments = validated.data.segments;
  } else {
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) {
      return { ok: false, error: 'Either "text" or "segments" argument is required.' };
    }
    segments = [text];
  }

  const totalChars = segments.reduce((acc, s) => acc + s.length, 0);
  if (totalChars > 15000) {
    return { ok: false, error: 'Total script length exceeds the 15,000 character limit.' };
  }

  let naturalVoiceTags: NaturalVoiceTag[] | undefined;
  if (obj.naturalVoiceTags !== undefined) {
    const tagsCheck = validateNaturalVoiceTags(obj.naturalVoiceTags);
    if (!tagsCheck.ok) return tagsCheck;
    naturalVoiceTags = tagsCheck.tags;
  }

  return {
    ok: true,
    data: {
      segments,
      language,
      forceNew,
      ...(naturalVoiceTags !== undefined ? { naturalVoiceTags } : {}),
    },
  };
}

export function validateBotSpeakPayload(
  raw: unknown,
): { ok: true; data: BotSpeakInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const extracted = extractSpeakContent(obj.text, obj.segments);
  const text = extracted.text;
  if (!text) {
    return { ok: false, error: 'Field "text" (or "segments") is required and cannot be empty.' };
  }
  if (text.length > 15000) {
    return { ok: false, error: 'Field "text" exceeds the 15,000 character limit.' };
  }

  const rawModel = typeof obj.model === 'string' ? obj.model.trim() : 'gemini-3.8-flash-tts';
  const model: GeminiTtsModelId = VALID_MODELS.has(rawModel as GeminiTtsModelId)
    ? (rawModel as GeminiTtsModelId)
    : 'gemini-3.8-flash-tts';

  const voice =
    typeof obj.voice === 'string' && obj.voice.trim()
      ? obj.voice.trim().slice(0, 160)
      : typeof obj.voiceRef === 'string' && obj.voiceRef.trim()
        ? obj.voiceRef.trim().slice(0, 160)
        : 'Kore';

  const language =
    typeof obj.language === 'string' && obj.language.trim()
      ? obj.language.trim().slice(0, 32)
      : 'th';

  const rawEmotion = typeof obj.emotion === 'string' ? obj.emotion.trim() : 'natural';
  const emotion = EMOTION_PRESETS.some((e) => e.id === rawEmotion) ? rawEmotion : 'natural';

  const style = typeof obj.style === 'string' ? obj.style.trim().slice(0, 400) : '';
  const speedNum = Number(obj.speed);
  const speed = Number.isFinite(speedNum) ? Math.max(0.7, Math.min(1.4, speedNum)) : 1.0;

  const ultraHuman = obj.ultraHuman === undefined ? true : Boolean(obj.ultraHuman);
  const naturalVoice = obj.naturalVoice === undefined ? true : Boolean(obj.naturalVoice);
  let naturalVoiceTags: NaturalVoiceTag[] | undefined;
  if (obj.naturalVoiceTags !== undefined) {
    const tagsCheck = validateNaturalVoiceTags(obj.naturalVoiceTags);
    if (!tagsCheck.ok) return tagsCheck;
    naturalVoiceTags = tagsCheck.tags;
  }

  const rawFormat = typeof obj.format === 'string' ? obj.format.trim().toLowerCase() : 'mp3';
  if (rawFormat !== 'mp3' && rawFormat !== 'wav') {
    return { ok: false, error: 'Field "format" must be either "mp3" or "wav".' };
  }

  const rawResponseType =
    typeof obj.responseType === 'string' ? obj.responseType.trim().toLowerCase() : 'json';
  const responseType = rawResponseType === 'audio' ? 'audio' : 'json';

  return {
    ok: true,
    data: {
      text,
      ...(extracted.segments ? { segments: extracted.segments } : {}),
      voice,
      language,
      emotion,
      style,
      speed,
      model,
      ultraHuman,
      naturalVoice,
      ...(naturalVoiceTags !== undefined ? { naturalVoiceTags } : {}),
      format: rawFormat,
      responseType,
      forceNew: obj.forceNew === true,
    },
  };
}

export const MCP_TOOLS = [
  {
    name: 'generate_speech',
    description:
      'Synthesize expressive, human-like speech audio from text using VoxCraft Studio Gemini TTS. Natural-voice directing is ON by default: breaths, light reactions and short pauses are added to your script automatically (words are never changed). Set naturalVoice=false only if the user asks for a plain, untouched read. Use naturalVoiceTags to limit which vocal tags may be added, e.g. ["breath","sigh"] to avoid laughing (or [] for pauses only); omit it if the user did not ask for specific sounds. Do not call auto_direct_script first unless you want to show the user the directed text. Accepts plain text, text with vocal tags (<breath>, <laugh>, <sigh>, <gasp>) and pause markers ([พัก X วิ], max 3s each, billed at 10 chars/sec), or a "segments" array. Returns MP3 or WAV audio (base64) plus a JSON summary containing archiveId, downloadPath, naturalVoice status, duration, and estimated API cost. If you did not receive the audio, call get_speech with that archiveId (or list_recent_speech to find it) instead of calling generate_speech again.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description:
            'The script text to convert into speech (Thai, English, or multilingual). May include <breath>, <laugh>, <sigh>, <gasp>, and [พัก X วิ] pause tags. Required unless "segments" is provided.',
        },
        segments: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional array of script segment strings (e.g. the "segments" output from auto_direct_script). Joined cleanly into one consistent-tone read.',
        },
        voice: {
          type: 'string',
          description:
            'Voice name or Voice ID (e.g., "Kore", "Puck", "Zephyr", a cloned "voice_..." ID, or an extended-catalog voice ID such as "th-th-storyteller-1" — always use the ID, not the display name). Defaults to "Kore".',
        },
        language: {
          type: 'string',
          description: 'Language code such as "th", "en", "ja", "ko", "zh", or "auto". Defaults to "th".',
        },
        emotion: {
          type: 'string',
          description:
            'Emotion preset: natural, warm, cheerful, excited, calm, whisper, storyteller, news, dramatic, empathetic, authoritative, playful.',
        },
        style: {
          type: 'string',
          description: 'Optional extra delivery style instructions (e.g. "slow warm radio host").',
        },
        speed: {
          type: 'number',
          description: 'Speaking speed multiplier between 0.7 and 1.4 (default 1.0).',
        },
        model: {
          type: 'string',
          enum: [
            'gemini-3.8-flash-tts',
            'gemini-3.8-flash-lite-tts',
            'gemini-2.5-flash-preview-tts',
            'gemini-2.5-pro-preview-tts',
          ],
          description: 'Gemini TTS model to use. Defaults to "gemini-3.8-flash-tts".',
        },
        ultraHuman: {
          type: 'boolean',
          description: 'Enable ultra-human natural pacing and breathing (default true).',
        },
        naturalVoice: {
          type: 'boolean',
          description:
            'Automatically run natural-voice directing (<breath>, <laugh>, <sigh>, <gasp>, and [พัก X วิ] up to 1s) before synthesis without changing words (default true). Automatically skipped if the script already contains vocal or pause tags. Set false only if the user asks for a plain, untouched read.',
        },
        naturalVoiceTags: {
          type: 'array',
          items: {
            type: 'string',
            enum: [...ALL_NATURAL_VOICE_TAGS],
          },
          description:
            'Use naturalVoiceTags to limit which vocal tags may be added, e.g. ["breath","sigh"] to avoid laughing, or [] for pauses only. If the user did not ask for specific sounds, omit it (defaults to the API key setting, or all four).',
        },
        format: {
          type: 'string',
          enum: ['mp3', 'wav'],
          description: 'Output audio format ("mp3" recommended for smaller payload, or "wav"). Defaults to "mp3".',
        },
        forceNew: {
          type: 'boolean',
          description:
            'An identical earlier request returns the stored file at no cost. Set true ONLY when the user explicitly asks for a new take (charged normally). Default false.',
        },
      },
    },
  },
  {
    name: 'auto_direct_script',
    description:
      'Preview or prepare a natural-voice directed script by inserting vocal tags (<breath>, <laugh>, <sigh>, <gasp>) and short pause markers ([พัก X วิ], max 1s each) WITHOUT splitting into new segments or changing any words. Note: generate_speech already runs natural-voice directing automatically by default (naturalVoice=true), so only call auto_direct_script first when you want to show or edit the directed text with the user before speaking.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Single raw script text to enrich with vocal tags and pauses (not split into new segments). Required unless "segments" is provided.',
        },
        segments: {
          type: 'array',
          items: { type: 'string' },
          maxItems: NATURALIZE_MAX_SEGMENTS,
          description: `Optional pre-split array of script segments (1–${NATURALIZE_MAX_SEGMENTS}). Returns the exact same number of segments in the same order with tags inserted.`,
        },
        language: {
          type: 'string',
          description: 'Language code ("th", "en", "auto", etc.). Defaults to "th".',
        },
        naturalVoiceTags: {
          type: 'array',
          items: {
            type: 'string',
            enum: [...ALL_NATURAL_VOICE_TAGS],
          },
          description:
            'Use naturalVoiceTags to limit which vocal tags may be added, e.g. ["breath","sigh"] to avoid laughing, or [] for pauses only. If the user did not ask for specific sounds, omit it (defaults to the API key setting, or all four).',
        },
        forceNew: {
          type: 'boolean',
          description: 'Identical earlier scripts are returned from cache at no cost. Set true only to force a fresh pass. Default false.',
        },
      },
    },
  },
  {
    name: 'list_voices',
    description:
      'List available Gemini TTS voices (prebuilt classic voices and optional custom/cloned voices) filtered by gender or search keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        gender: {
          type: 'string',
          enum: ['all', 'female', 'male'],
          description: 'Optional gender filter.',
        },
        search: {
          type: 'string',
          description: 'Optional keyword to filter voice names or traits.',
        },
        includeCustom: {
          type: 'boolean',
          description: 'Include custom/cloned voices stored in the Gemini API project (default true).',
        },
      },
    },
  },
  {
    name: 'list_recent_speech',
    description:
      'List your most recent generated speech recordings (newest first) with their archiveId, createdAt, durationSec, format, voiceUsed, textPreview (first 60 chars), and sizeBytes. Use this when audio from a previous generate_speech call was missed, then pass the archiveId to get_speech instead of generating again.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'Maximum number of recent recordings to return (1–20, default 10).',
        },
      },
    },
  },
  {
    name: 'get_speech',
    description:
      'Fetch the stored audio of a previously generated recording by its archiveId (free, no Gemini call). Use this to recover audio returned by generate_speech or found via list_recent_speech instead of calling generate_speech again.',
    inputSchema: {
      type: 'object',
      properties: {
        archiveId: {
          type: 'string',
          description: 'The archiveId returned by generate_speech or list_recent_speech.',
        },
      },
      required: ['archiveId'],
    },
  },
] as const;

/** Scope filter for MCP history/audio recovery: personal keys see only their owner; service keys see only their on-behalf-of end user. */
export function mcpHistoryScope(identity: {
  actor: 'bot' | 'personal_key' | 'service_key';
  uid: string;
  voiceUid?: string;
}): { ownerUid: string; includeLegacy: false } {
  if (identity.actor === 'service_key') {
    return { ownerUid: identity.voiceUid || identity.uid, includeLegacy: false };
  }
  return { ownerUid: identity.uid, includeLegacy: false };
}

export interface RecentSpeechItem {
  archiveId: string;
  createdAt: string;
  durationSec: number;
  format: 'mp3' | 'wav';
  voiceUsed: string;
  textPreview: string;
  sizeBytes: number;
}

export interface StoredSpeechAudio {
  archiveId: string;
  audioBase64: string;
  mimeType: string;
  format: 'mp3' | 'wav';
  fileSizeBytes: number;
}

export interface McpToolHandlers {
  generateSpeech: (input: BotSpeakInput) => Promise<{
    archiveId?: string;
    audioBase64: string;
    mimeType: string;
    format: 'mp3' | 'wav';
    durationSec: number;
    fileSizeBytes: number;
    modelUsed: string;
    voiceUsed: string;
    usage: UsageCostSummary;
    /** true when an identical earlier result was returned without a new Gemini call. */
    reused?: boolean;
    /** Whether natural-voice directing was applied or why it was skipped. */
    naturalVoice?: NaturalVoiceStatus;
  }>;
  autoDirectScript: (input: BotDirectInput) => Promise<{
    text: string;
    segments: string[];
    unchanged: number;
    usage: UsageCostSummary;
    /** true when an identical earlier result was returned from cache without a new Gemini call. */
    reused?: boolean;
  }>;
  listCustomVoices: () => Promise<
    Array<{ voiceRef: string; name: string; kind: string; description: string }>
  >;
  listRecentSpeech: (limit: number) => Promise<RecentSpeechItem[]>;
  getSpeech: (archiveId: string) => Promise<StoredSpeechAudio | null>;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

async function processSingleRpc(
  req: JsonRpcRequest,
  handlers: McpToolHandlers,
): Promise<JsonRpcResponse | null> {
  if (!req || typeof req !== 'object' || typeof req.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id: req?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC request.' },
    };
  }

  const isNotification = req.id === undefined;
  const id = req.id ?? null;
  const method = req.method;
  const params = (req.params && typeof req.params === 'object' ? req.params : {}) as Record<
    string,
    unknown
  >;

  if (method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion =
      typeof params.protocolVersion === 'string' && params.protocolVersion.trim()
        ? params.protocolVersion.trim()
        : '2025-03-26';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'voxcraft-studio-mcp',
          version: '1.0.0',
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: [] } };
  }

  if (method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: [] } };
  }

  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object'
        ? (params.arguments as Record<string, unknown>)
        : {};

    try {
      if (toolName === 'list_voices') {
        const genderFilter = typeof args.gender === 'string' ? args.gender.toLowerCase() : 'all';
        const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
        const includeCustom = args.includeCustom !== false;

        let voices = PREBUILT_GEMINI_VOICES.map((v) => ({
          voiceRef: v.voiceRef,
          name: v.name,
          kind: v.kind,
          gender: v.gender,
          pitch: v.pitch ?? 'medium',
          trait: v.traitEn,
          description: v.descriptionEn,
        }));

        if (includeCustom) {
          try {
            const custom = await handlers.listCustomVoices();
            voices = [
              ...custom.map((c) => ({
                voiceRef: c.voiceRef,
                name: c.name,
                kind: c.kind as 'replicated' | 'designed',
                gender: 'neutral' as const,
                pitch: 'medium' as const,
                trait: 'Custom Voice',
                description: c.description || 'Project custom voice',
              })),
              ...voices,
            ];
          } catch {
            // Keep prebuilt voices even if custom voice lookup is unavailable
          }
        }

        if (genderFilter === 'female' || genderFilter === 'male') {
          voices = voices.filter((v) => v.gender === genderFilter || v.kind !== 'prebuilt');
        }
        if (search) {
          voices = voices.filter(
            (v) =>
              v.name.toLowerCase().includes(search) ||
              v.voiceRef.toLowerCase().includes(search) ||
              v.trait.toLowerCase().includes(search) ||
              v.description.toLowerCase().includes(search),
          );
        }

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ count: voices.length, voices }, null, 2),
              },
            ],
            isError: false,
          },
        };
      }

      if (toolName === 'auto_direct_script') {
        const validated = validateBotDirectPayload(args);
        if (!validated.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Validation error: ${validated.error}` }],
              isError: true,
            },
          };
        }
        const directed = await handlers.autoDirectScript(validated.data);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(directed, null, 2) }],
            isError: false,
          },
        };
      }

      if (toolName === 'generate_speech') {
        const validated = validateBotSpeakPayload({ ...args, responseType: 'json' });
        if (!validated.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Validation error: ${validated.error}` }],
              isError: true,
            },
          };
        }
        const generated = await handlers.generateSpeech(validated.data);
        const rawArchiveId = typeof generated.archiveId === 'string' ? generated.archiveId.trim() : '';
        const archiveId = rawArchiveId && isSafeBotRecordId(rawArchiveId) ? rawArchiveId : '';
        const summary = {
          ...(archiveId
            ? {
                archiveId,
                downloadPath: `/api/bot/history/${archiveId}/audio?download=1`,
                hint: 'If you did not receive the audio, call get_speech with this archiveId instead of generating again.',
              }
            : {}),
          format: generated.format,
          mimeType: generated.mimeType,
          durationSec: Number(generated.durationSec.toFixed(2)),
          fileSizeBytes: generated.fileSizeBytes,
          modelUsed: generated.modelUsed,
          voiceUsed: generated.voiceUsed,
          estimatedCostUsd: generated.usage.estimatedCostUsd,
          estimatedCostThb: generated.usage.estimatedCostThb,
          reused: generated.reused === true,
          ...(generated.naturalVoice ? { naturalVoice: generated.naturalVoice } : {}),
        };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'audio',
                data: generated.audioBase64,
                mimeType: generated.mimeType,
              },
              {
                type: 'text',
                text: JSON.stringify(summary, null, 2),
              },
            ],
            isError: false,
          },
        };
      }

      if (toolName === 'list_recent_speech') {
        const rawLimit = args.limit === undefined || args.limit === null ? 10 : Number(args.limit);
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.floor(rawLimit))) : 10;
        const items = await handlers.listRecentSpeech(limit);
        const recordings = items.slice(0, limit).map((item) => ({
          archiveId: item.archiveId,
          createdAt: item.createdAt,
          durationSec: Number(item.durationSec.toFixed(2)),
          format: item.format,
          voiceUsed: item.voiceUsed,
          textPreview: item.textPreview.slice(0, 60),
          sizeBytes: item.sizeBytes,
        }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ count: recordings.length, recordings }, null, 2),
              },
            ],
            isError: false,
          },
        };
      }

      if (toolName === 'get_speech') {
        const archiveId = typeof args.archiveId === 'string' ? args.archiveId.trim() : '';
        if (!isSafeBotRecordId(archiveId)) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [
                {
                  type: 'text',
                  text: 'Validation error: Field "archiveId" is required and must be a valid recording ID.',
                },
              ],
              isError: true,
            },
          };
        }
        const audio = await handlers.getSpeech(archiveId);
        if (!audio) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: 'Audio not found or expired.' }],
              isError: true,
            },
          };
        }
        const summary = {
          archiveId: audio.archiveId,
          downloadPath: `/api/bot/history/${audio.archiveId}/audio?download=1`,
          format: audio.format,
          mimeType: audio.mimeType,
          fileSizeBytes: audio.fileSizeBytes,
          reused: true,
        };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'audio',
                data: audio.audioBase64,
                mimeType: audio.mimeType,
              },
              {
                type: 'text',
                text: JSON.stringify(summary, null, 2),
              },
            ],
            isError: false,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    } catch (err) {
      const quota = isFirestoreDailyQuotaError(err) ? firestoreDailyQuotaInfo() : null;
      const msg = quota ? `${quota.code}: ${quota.message}` : err instanceof Error ? err.message : String(err);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Tool execution failed: ${msg}` }],
          isError: true,
        },
      };
    }
  }

  if (isNotification) return null;

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export const MAX_MCP_BATCH_SIZE = 10;
export const MAX_MCP_TOOL_CALLS_PER_POST = 5;

export interface McpJsonRpcOptions {
  maxBatchSize?: number;
  maxToolCallsPerPost?: number;
  checkGeneralRateLimit?: (cost: number) => { allowed: boolean; retryAfterSec: number };
}

export async function handleMcpJsonRpc(
  payload: unknown,
  handlers: McpToolHandlers,
  options?: McpJsonRpcOptions,
): Promise<{ status: number; body: unknown; retryAfterSec?: number }> {
  const maxBatchSize = options?.maxBatchSize ?? MAX_MCP_BATCH_SIZE;
  const maxToolCallsPerPost = options?.maxToolCallsPerPost ?? MAX_MCP_TOOL_CALLS_PER_POST;

  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return {
        status: 400,
        body: {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Empty JSON-RPC batch.' },
        },
      };
    }
    if (payload.length > maxBatchSize) {
      return {
        status: 400,
        body: {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `JSON-RPC batch size exceeds maximum of ${maxBatchSize}.`,
          },
        },
      };
    }

    let toolCallCount = 0;
    for (const item of payload) {
      if (item && typeof item === 'object' && (item as { method?: unknown }).method === 'tools/call') {
        toolCallCount += 1;
      }
    }
    if (toolCallCount > maxToolCallsPerPost) {
      return {
        status: 400,
        body: {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `JSON-RPC batch exceeds maximum of ${maxToolCallsPerPost} tool calls per request.`,
          },
        },
      };
    }

    if (options?.checkGeneralRateLimit) {
      const limit = options.checkGeneralRateLimit(payload.length);
      if (!limit.allowed) {
        return {
          status: 429,
          retryAfterSec: limit.retryAfterSec,
          body: {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32029,
              message: `Rate limit exceeded. Retry after ${limit.retryAfterSec}s.`,
            },
          },
        };
      }
    }

    const responses: JsonRpcResponse[] = [];
    for (const item of payload) {
      const res = await processSingleRpc(item as JsonRpcRequest, handlers);
      if (res) responses.push(res);
    }
    if (responses.length === 0) {
      return { status: 202, body: null };
    }
    return { status: 200, body: responses };
  }

  if (options?.checkGeneralRateLimit) {
    const limit = options.checkGeneralRateLimit(1);
    if (!limit.allowed) {
      return {
        status: 429,
        retryAfterSec: limit.retryAfterSec,
        body: {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32029,
            message: `Rate limit exceeded. Retry after ${limit.retryAfterSec}s.`,
          },
        },
      };
    }
  }

  const single = await processSingleRpc(payload as JsonRpcRequest, handlers);
  if (!single) {
    return { status: 202, body: null };
  }
  return { status: 200, body: single };
}
