export type StudioTheme = 'dark' | 'light' | 'analog';
export type AppLocale = 'th' | 'en';
export type StudioTab = 'studio' | 'voices' | 'history' | 'keys' | 'bot' | 'credits' | 'admin';
export type ClientRole = 'owner' | 'trusted' | 'user';
export type ScriptMode = 'single' | 'segments' | 'dual';

export type GeminiTtsModelId =
  | 'gemini-3.8-flash-tts'
  | 'gemini-3.8-flash-lite-tts'
  | 'gemini-2.5-flash-preview-tts'
  | 'gemini-2.5-pro-preview-tts';

export type VoiceKind = 'prebuilt' | 'cloned_id' | 'replicated' | 'designed';
export type VoicePitch = 'low' | 'medium' | 'high';
export type VoiceContext =
  | 'Conversational'
  | 'Podcast'
  | 'Audiobook'
  | 'News'
  | 'Commercial'
  | 'Education'
  | 'Gaming'
  | 'Meditation';

export interface VoiceFilterState {
  gender: 'all' | 'female' | 'male';
  languageCode: string; // 'all' or BCP-47 like 'th-TH', 'en-US'
  pitch: 'all' | VoicePitch;
  context: 'all' | VoiceContext;
  search: string;
  onlyCustom: boolean;
  onlyFavorites: boolean;
}

export interface VoiceEntry {
  id: string;
  name: string;
  kind: VoiceKind;
  voiceRef: string; // e.g., 'Kore' or 'voice_abc123' or extended catalog voice ID
  gender: 'female' | 'male' | 'neutral';
  pitch?: VoicePitch;
  languageCode?: string; // 'multilingual' or BCP-47 like 'th-TH', 'en-US'
  accent?: string;
  contexts?: VoiceContext[];
  traitEn: string;
  traitTh: string;
  descriptionEn: string;
  descriptionTh: string;
  fromExtendedCatalog?: boolean;
  createdAt?: number;
}

export interface ScriptSegment {
  id: string;
  speaker: 'A' | 'B';
  text: string;
  emotion: string;
  customStyle: string;
  speed: number; // 0.7 to 1.4
  pauseAfterMs: number; // 0 to 3000
}

export interface UsageCostSummary {
  model: string;
  action: 'preview' | 'quick_preview' | 'generate' | 'direct' | 'transcribe';
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  estimatedCostThb: number;
  cached?: boolean;
  estimatedFromFallback?: boolean;
  timestamp: number;
}

export interface CostLedger {
  totalCostUsd: number;
  totalCostThb: number;
  totalCalls: number;
  cachedPreviewHits: number;
  monthKey: string; // YYYY-MM
  monthCostUsd: number;
  monthCostThb: number;
  monthCalls: number;
  lastCall: UsageCostSummary | null;
}

export interface HistoryRecordMeta {
  id: string;
  title: string;
  textPreview: string;
  mode: ScriptMode;
  model: GeminiTtsModelId;
  language: string;
  voiceName: string;
  voiceRef: string;
  secondaryVoiceName?: string;
  secondaryVoiceRef?: string;
  ultraHuman: boolean;
  autoDirected: boolean;
  durationSec: number;
  fileSizeBytes: number;
  createdAt: number;
  segments: ScriptSegment[];
  /** Each segment's text and where it sits in the audio (for SRT); absent for dual-speaker and old records. */
  timeline?: Array<{ text: string; startSec: number; endSec: number; silences?: Array<{ startSec: number; endSec: number }> }>;
  usage?: UsageCostSummary;
  audioUrl?: string;
  storagePath?: string;
  audioFormat?: 'mp3' | 'wav';
  syncedToCloud?: boolean;
}

export interface HistoryRecord extends HistoryRecordMeta {
  audioBlob?: Blob | null;
}

export interface StudioPreferences {
  theme: StudioTheme;
  locale: AppLocale;
  defaultModel: GeminiTtsModelId;
  defaultLanguage: string;
  defaultVoiceRef: string;
}

export interface SpeakRequestPayload {
  model: GeminiTtsModelId;
  mode: ScriptMode;
  language: string;
  voiceRef: string;
  secondaryVoiceRef?: string;
  speakerAName?: string;
  speakerBName?: string;
  ultraHuman: boolean;
  globalSpeed: number;
  globalStyle?: string;
  segments: Array<{
    speaker: 'A' | 'B';
    text: string;
    emotion: string;
    customStyle: string;
    speed: number;
    pauseAfterMs: number;
  }>;
  /** Ask the server to store this result in the caller's cloud history. */
  saveToHistory?: {
    id: string;
    title: string;
    voiceName: string;
    secondaryVoiceName?: string;
    autoDirected: boolean;
  };
}

export type SaveToHistory = NonNullable<SpeakRequestPayload['saveToHistory']>;

export interface SpeakResponsePayload {
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  fileSizeBytes: number;
  modelUsed: string;
  usage?: UsageCostSummary;
  /** Where each requested segment sits in the audio, in order; absent for a dual-speaker call. */
  segmentTimes?: Array<{ startSec: number; endSec: number; silences?: Array<{ startSec: number; endSec: number }> }>;
  /** Present when the server stored the result in cloud history. */
  cloud?: {
    recordId: string;
    storagePath: string;
    audioUrl: string;
    fileSizeBytes: number;
    audioFormat: 'mp3';
    expiresAtMs: number;
  };
}

export interface DirectRequestPayload {
  text: string;
  language: string;
  mode: ScriptMode;
  ultraHuman: boolean;
  speakerAName?: string;
  speakerBName?: string;
}

export interface DirectResponsePayload {
  segments: Array<{
    speaker: 'A' | 'B';
    text: string;
    emotion: string;
    customStyle: string;
    speed: number;
    pauseAfterMs: number;
  }>;
  directorNotes: string;
  usage?: UsageCostSummary;
}
