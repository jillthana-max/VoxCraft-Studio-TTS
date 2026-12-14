/**
 * Pure validation and Streamable HTTP MCP (JSON-RPC 2.0) protocol helpers
 * for external bot integrations (e.g. OpenBot Streamable HTTP MCP & Bot REST API).
 * Note: All relative imports keep explicit `.ts` extensions for Node.js v22 production runtime.
 */
import { EMOTION_PRESETS, PREBUILT_GEMINI_VOICES } from '../shared/catalog.ts';
import type { GeminiTtsModelId, UsageCostSummary } from '../shared/types.ts';

const VALID_MODELS = new Set<GeminiTtsModelId>([
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
]);

export interface BotSpeakInput {
  text: string;
  voice: string;
  language: string;
  emotion: string;
  style: string;
  speed: number;
  model: GeminiTtsModelId;
  ultraHuman: boolean;
  format: 'mp3' | 'wav';
  responseType: 'json' | 'audio';
  /** Skip reuse of an identical earlier result and generate a new take (charged normally). */
  forceNew: boolean;
}

export function validateBotSpeakPayload(
  raw: unknown,
): { ok: true; data: BotSpeakInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const text = typeof obj.text === 'string' ? obj.text.trim() : '';
  if (!text) {
    return { ok: false, error: 'Field "text" is required and cannot be empty.' };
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
      voice,
      language,
      emotion,
      style,
      speed,
      model,
      ultraHuman,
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
      'Synthesize expressive, human-like speech audio from text using VoxCraft Studio Gemini TTS. Returns MP3 or WAV audio (base64) with duration and estimated API cost.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The script text to convert into speech (Thai, English, or multilingual).',
        },
        voice: {
          type: 'string',
          description:
            'Voice name or custom Voice ID (e.g., "Kore", "Puck", "Zephyr", or a cloned "voice_..." ID). Defaults to "Kore".',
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
      required: ['text'],
    },
  },
  {
    name: 'auto_direct_script',
    description:
      'Analyze a raw script and break it into emotionally directed segments with natural pauses, speed, and vocal cues (<breath>, <laugh>, <sigh>) ready for Gemini TTS.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The raw script text to analyze and direct.',
        },
        language: {
          type: 'string',
          description: 'Language code ("th", "en", "auto", etc.). Defaults to "th".',
        },
        mode: {
          type: 'string',
          enum: ['segments', 'dual'],
          description: 'Use "segments" for single narrator or "dual" for two-speaker dialogue.',
        },
        ultraHuman: {
          type: 'boolean',
          description: 'Insert organic human vocal burst cues when helpful (default true).',
        },
        forceNew: {
          type: 'boolean',
          description: 'Identical earlier scripts are returned from cache at no cost. Set true only to force a fresh analysis. Default false.',
        },
      },
      required: ['text'],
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
] as const;

export interface McpToolHandlers {
  generateSpeech: (input: BotSpeakInput) => Promise<{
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
  }>;
  autoDirectScript: (input: {
    text: string;
    language: string;
    mode: 'segments' | 'dual';
    ultraHuman: boolean;
    forceNew: boolean;
  }) => Promise<{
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
  }>;
  listCustomVoices: () => Promise<
    Array<{ voiceRef: string; name: string; kind: string; description: string }>
  >;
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
        const rawText = typeof args.text === 'string' ? args.text.trim() : '';
        if (!rawText) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: 'Error: "text" argument is required.' }],
              isError: true,
            },
          };
        }
        const directed = await handlers.autoDirectScript({
          text: rawText,
          language: typeof args.language === 'string' && args.language.trim() ? args.language.trim() : 'th',
          mode: args.mode === 'dual' ? 'dual' : 'segments',
          ultraHuman: args.ultraHuman !== false,
          forceNew: args.forceNew === true,
        });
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
        const summary = {
          format: generated.format,
          mimeType: generated.mimeType,
          durationSec: Number(generated.durationSec.toFixed(2)),
          fileSizeBytes: generated.fileSizeBytes,
          modelUsed: generated.modelUsed,
          voiceUsed: generated.voiceUsed,
          estimatedCostUsd: generated.usage.estimatedCostUsd,
          estimatedCostThb: generated.usage.estimatedCostThb,
          reused: generated.reused === true,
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

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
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

export async function handleMcpJsonRpc(
  payload: unknown,
  handlers: McpToolHandlers,
): Promise<{ status: number; body: unknown }> {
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

  const single = await processSingleRpc(payload as JsonRpcRequest, handlers);
  if (!single) {
    return { status: 202, body: null };
  }
  return { status: 200, body: single };
}
