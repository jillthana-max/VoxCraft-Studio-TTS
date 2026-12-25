import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  ChevronRight,
  Coins,
  FileText,
  Heart,
  Loader2,
  Mic,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  EMOTION_PRESETS,
  GEMINI_TTS_MODELS,
  STARTER_SCRIPTS,
  SUPPORTED_LANGUAGES,
  VOCAL_EFFECT_TAGS,
} from '../shared/catalog';
import { formatThb, formatUsd } from '../shared/costUtils';
import { isVoiceFavorited } from '../shared/voiceFilter';
import { splitTextIntoSegments } from '../server/ttsPayload';
import type {
  AppLocale,
  CostLedger,
  GeminiTtsModelId,
  HistoryRecord,
  ScriptMode,
  ScriptSegment,
  SpeakResponsePayload,
  UsageCostSummary,
  VoiceEntry,
  VoiceFilterState,
} from '../shared/types';
import { base64ToBlob, convertBlobToWavBase64 } from '../utils/audioClient';
import { authFetch } from '../utils/firebase';
import { formatCredits, previewSnippet } from '../utils/creditFormat';
import { quoteSpeak, type PricingTable } from '../shared/pricing';
import { billableTextChars, formatPauseTag } from '../shared/pauseTags';
import { estimateSpeechSec } from '../shared/subtitles';
import { t } from '../utils/i18n';
import { COMPACT_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import { BottomSheet } from './BottomSheet';
import { StepTitle } from './StepTitle';
import { VoicePickerModal } from './VoicePickerModal';

export interface StudioState {
  mode: ScriptMode;
  model: GeminiTtsModelId;
  language: string;
  voiceRef: string;
  secondaryVoiceRef: string;
  speakerAName: string;
  speakerBName: string;
  ultraHuman: boolean;
  globalEmotion: string;
  globalStyle: string;
  globalSpeed: number;
  segments: ScriptSegment[];
}

interface StudioViewProps {
  locale: AppLocale;
  state: StudioState;
  onChangeState: (updater: (prev: StudioState) => StudioState) => void;
  allVoices: VoiceEntry[];
  filteredVoices: VoiceEntry[];
  voiceFilters: VoiceFilterState;
  onChangeVoiceFilters: (patch: Partial<VoiceFilterState>) => void;
  onResetVoiceFilters: () => void;
  isLoadingCatalog: boolean;
  isLoadingMoreCatalog: boolean;
  nextPageToken: string | null;
  onLoadMoreCatalog: () => void;
  catalogSource: 'api' | 'classic';
  favoriteVoices: VoiceEntry[];
  favoriteVoiceRefs: Set<string>;
  customVoiceCount: number;
  newlyLoadedVoiceRefs: Set<string>;
  onToggleFavoriteVoice: (voice: VoiceEntry) => void;
  costLedger: CostLedger;
  onRecordUsageCost: (usage: UsageCostSummary) => void;
  onResetCostLedger: () => void;
  previewingVoiceRef: string | null;
  onPreviewVoice: (voice: VoiceEntry) => void;
  /** The finished-audio player is playing. */
  isPlayerPlaying: boolean;
  /** Silences the player and any voice sample, so a script preview never plays over them. */
  onStopOtherAudio: () => void;
  onAudioGenerated: (record: HistoryRecord) => void;
  onOpenVoiceLab: () => void;
  /** Price table for credit labels; null for free roles (owner/trusted). */
  pricing?: PricingTable | null;
  /** Speaking rate learned from this user's history, for the length estimate. */
  charsPerSec?: number;
}

/** 75.4 → "1:15" */
function formatClock(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** 1 sample of silence. */
const SILENT_WAV = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

function makeSegmentId(): string {
  return `seg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function StudioView({
  locale,
  state,
  onChangeState,
  allVoices,
  filteredVoices,
  voiceFilters,
  onChangeVoiceFilters,
  onResetVoiceFilters,
  isLoadingCatalog,
  isLoadingMoreCatalog,
  nextPageToken,
  onLoadMoreCatalog,
  catalogSource,
  favoriteVoices,
  favoriteVoiceRefs,
  customVoiceCount,
  newlyLoadedVoiceRefs,
  onToggleFavoriteVoice,
  costLedger,
  onRecordUsageCost,
  onResetCostLedger,
  previewingVoiceRef,
  onPreviewVoice,
  isPlayerPlaying,
  onStopOtherAudio,
  onAudioGenerated,
  onOpenVoiceLab,
  pricing = null,
  charsPerSec,
}: StudioViewProps) {
  // The Google-cost estimate is for the owner/trusted only; paying users see credit prices instead
  const showCostEstimate = pricing === null;
  const [focusedSegmentId, setFocusedSegmentId] = useState<string>(
    state.segments[0]?.id ?? '',
  );
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // Pop-up Voice Picker & Collapsible Settings Panel state
  const [voicePickerTarget, setVoicePickerTarget] = useState<'A' | 'B' | null>(null);
  const isCompact = useMediaQuery(COMPACT_QUERY);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const closeOptions = useCallback(() => setOptionsOpen(false), []);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);

  // Generation & Auto-Director state
  const [isGenerating, setIsGenerating] = useState(false);
  const [isQuickPreviewing, setIsQuickPreviewing] = useState(false);
  const [isPlayingQuickPreview, setIsPlayingQuickPreview] = useState(false);
  const [isNaturalizing, setIsNaturalizing] = useState(false);
  const [naturalizeNote, setNaturalizeNote] = useState<string | null>(null);
  const [autoDirectedFlag, setAutoDirectedFlag] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<{ current: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const quickPreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const quickPreviewUrlRef = useRef<string | null>(null);
  // Request whose audio is ready but was not allowed to start by itself; the next tap plays it for free
  const blockedPreviewRef = useRef<string | null>(null);

  // Mic Recording (Gemini Transcribe) state
  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micChunksRef = useRef<BlobPart[]>([]);
  const micStartedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!state.segments.some((s) => s.id === focusedSegmentId) && state.segments[0]) {
      setFocusedSegmentId(state.segments[0].id);
    }
  }, [state.segments, focusedSegmentId]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      audioCtxRef.current?.close().catch(() => {});
      if (quickPreviewAudioRef.current) {
        quickPreviewAudioRef.current.pause();
      }
      if (quickPreviewUrlRef.current) {
        URL.revokeObjectURL(quickPreviewUrlRef.current);
      }
    };
  }, []);

  const activeVoiceObj =
    allVoices.find((v) => v.voiceRef === state.voiceRef) ?? allVoices[0];
  const secondaryVoiceObj =
    allVoices.find((v) => v.voiceRef === state.secondaryVoiceRef) ?? allVoices[1] ?? allVoices[0];
  const activeVoiceFavorited = activeVoiceObj
    ? isVoiceFavorited(favoriteVoiceRefs, activeVoiceObj.voiceRef)
    : false;
  const secondaryVoiceFavorited = secondaryVoiceObj
    ? isVoiceFavorited(favoriteVoiceRefs, secondaryVoiceObj.voiceRef)
    : false;
  const selectedModelInfo =
    GEMINI_TTS_MODELS.find((m) => m.id === state.model) ?? GEMINI_TTS_MODELS[0];
  const selectedLangInfo =
    SUPPORTED_LANGUAGES.find((l) => l.code === state.language) ?? SUPPORTED_LANGUAGES[0];

  const openVoicePicker = (target: 'A' | 'B') => {
    if (voiceFilters.languageCode !== 'all') {
      onChangeVoiceFilters({ languageCode: 'all' });
    }
    setVoicePickerTarget(target);
  };

  const formatCostAction = (action?: UsageCostSummary['action']): string => {
    switch (action) {
      case 'preview':
        return t(locale, 'costActionPreview');
      case 'quick_preview':
        return t(locale, 'costActionQuickPreview');
      case 'direct':
        return t(locale, 'costActionDirect');
      case 'transcribe':
        return t(locale, 'costActionTranscribe');
      case 'generate':
      default:
        return t(locale, 'costActionGenerate');
    }
  };

  const totalChars = state.segments.reduce((acc, seg) => acc + seg.text.length, 0);

  const appendTextToActiveSegment = (incoming: string) => {
    const clean = incoming.trim();
    if (!clean) return;
    onChangeState((prev) => {
      const targetId = prev.segments.some((s) => s.id === focusedSegmentId)
        ? focusedSegmentId
        : prev.segments[0]?.id;
      return {
        ...prev,
        segments: prev.segments.map((s) => {
          if (s.id !== targetId) return s;
          const spacer = s.text.trim().length > 0 ? ' ' : '';
          return { ...s, text: `${s.text.trimEnd()}${spacer}${clean}` };
        }),
      };
    });
  };

  const insertTagAtCursor = (tag: string, targetSegId?: string) => {
    const segId = targetSegId || focusedSegmentId || state.segments[0]?.id;
    if (!segId) return;
    const textarea = textareaRefs.current[segId];

    onChangeState((prev) => ({
      ...prev,
      segments: prev.segments.map((seg) => {
        if (seg.id !== segId) return seg;
        const start = textarea?.selectionStart ?? seg.text.length;
        const end = textarea?.selectionEnd ?? seg.text.length;
        const before = seg.text.slice(0, start);
        const after = seg.text.slice(end);
        const padBefore = before.length > 0 && !before.endsWith(' ') ? ' ' : '';
        const padAfter = after.length > 0 && !after.startsWith(' ') ? ' ' : ' ';
        const nextText = `${before}${padBefore}${tag}${padAfter}${after}`;
        requestAnimationFrame(() => {
          const el = textareaRefs.current[segId];
          if (el) {
            const pos = before.length + padBefore.length + tag.length + padAfter.length;
            el.focus();
            el.setSelectionRange(pos, pos);
          }
        });
        return { ...seg, text: nextText };
      }),
    }));
  };

  // Record mic and send to Gemini 3.5 Transcribe
  const toggleGeminiMic = async () => {
    setErrorMsg(null);
    if (isRecordingMic) {
      mediaRecorderRef.current?.stop();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const tickMeter = () => {
        analyser.getByteFrequencyData(dataArr);
        let sum = 0;
        for (let i = 0; i < dataArr.length; i++) sum += dataArr[i];
        setMicLevel(Math.min(100, Math.round((sum / dataArr.length) * 1.4)));
        rafRef.current = requestAnimationFrame(tickMeter);
      };
      tickMeter();

      const recorder = new MediaRecorder(stream);
      micChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) micChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        setMicLevel(0);
        stream.getTracks().forEach((tr) => tr.stop());
        ctx.close().catch(() => {});
        setIsRecordingMic(false);

        const blob = new Blob(micChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 400) return;

        setIsTranscribing(true);
        try {
          const { base64: audioBase64, mimeType } = await convertBlobToWavBase64(blob);
          const resp = await authFetch('/api/tts/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType,
              language: state.language,
              durationSec: Math.max(1, Math.round((Date.now() - micStartedAtRef.current) / 1000)),
            }),
          });
          const data = await resp.json();
          if (!resp.ok) {
            setErrorMsg(data.error || 'Transcription failed.');
            return;
          }
          if (data.usage) {
            onRecordUsageCost({ ...data.usage, action: 'transcribe' });
          }
          if (data.text) {
            appendTextToActiveSegment(data.text);
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Transcription request failed.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      micStartedAtRef.current = Date.now();
      recorder.start();
      setIsRecordingMic(true);
    } catch {
      setErrorMsg(
        locale === 'th'
          ? 'ไม่สามารถเข้าถึงไมโครโฟนได้ กรุณาตรวจสอบสิทธิ์ไมโครโฟนในเบราว์เซอร์'
          : 'Unable to access microphone. Please check browser microphone permissions.',
      );
    }
  };

  const handleModeSwitch = (nextMode: ScriptMode) => {
    setErrorMsg(null);
    onChangeState((prev) => {
      if (nextMode === prev.mode) return prev;

      if (nextMode === 'single') {
        const merged = prev.segments
          .map((s) => s.text.trim())
          .filter(Boolean)
          .join('\n\n');
        return {
          ...prev,
          mode: 'single',
          segments: [
            {
              id: prev.segments[0]?.id || makeSegmentId(),
              speaker: 'A',
              text: merged,
              emotion: prev.globalEmotion,
              customStyle: prev.globalStyle,
              speed: prev.globalSpeed,
              pauseAfterMs: 0,
            },
          ],
        };
      }

      if (nextMode === 'segments') {
        if (prev.segments.length === 1) {
          const chunks = splitTextIntoSegments(prev.segments[0].text);
          if (chunks.length > 1) {
            return {
              ...prev,
              mode: 'segments',
              segments: chunks.map((text) => ({
                id: makeSegmentId(),
                speaker: 'A',
                text,
                emotion: prev.globalEmotion,
                customStyle: prev.globalStyle,
                speed: prev.globalSpeed,
                pauseAfterMs: 400,
              })),
            };
          }
        }
        return { ...prev, mode: 'segments' };
      }

      // Dual-speaker mode: ensure at least 2 alternating turns
      const existing = prev.segments.filter((s) => s.text.trim().length > 0);
      if (existing.length >= 2) {
        return {
          ...prev,
          mode: 'dual',
          segments: existing.map((s, idx) => ({
            ...s,
            speaker: idx % 2 === 0 ? 'A' : 'B',
          })),
        };
      }
      if (existing.length === 1) {
        return {
          ...prev,
          mode: 'dual',
          segments: [
            { ...existing[0], speaker: 'A' },
            {
              id: makeSegmentId(),
              speaker: 'B',
              text: '',
              emotion: 'warm',
              customStyle: '',
              speed: 1.0,
              pauseAfterMs: 350,
            },
          ],
        };
      }
      return {
        ...prev,
        mode: 'dual',
        segments: STARTER_SCRIPTS.dualTh.map((item) => ({
          id: makeSegmentId(),
          ...item,
        })),
      };
    });
  };

  const handleLoadStarter = () => {
    setErrorMsg(null);
    onChangeState((prev) => {
      if (prev.mode === 'dual') {
        return {
          ...prev,
          segments: STARTER_SCRIPTS.dualTh.map((item) => ({
            id: makeSegmentId(),
            ...item,
          })),
        };
      }
      const sample = prev.language === 'en' ? STARTER_SCRIPTS.singleEn : STARTER_SCRIPTS.singleTh;
      if (prev.mode === 'segments') {
        const parts = splitTextIntoSegments(sample);
        return {
          ...prev,
          segments: parts.map((text, i) => ({
            id: makeSegmentId(),
            speaker: 'A',
            text,
            emotion: i === 0 ? 'storyteller' : 'warm',
            customStyle: '',
            speed: 1.0,
            pauseAfterMs: 450,
          })),
        };
      }
      return {
        ...prev,
        segments: [
          {
            id: prev.segments[0]?.id || makeSegmentId(),
            speaker: 'A',
            text: sample,
            emotion: prev.globalEmotion,
            customStyle: prev.globalStyle,
            speed: prev.globalSpeed,
            pauseAfterMs: 0,
          },
        ],
      };
    });
  };

  const handleAutoSplit = () => {
    const combined = state.segments
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join('\n');
    const chunks = splitTextIntoSegments(combined);
    if (chunks.length === 0) return;

    onChangeState((prev) => ({
      ...prev,
      mode: prev.mode === 'dual' ? 'dual' : 'segments',
      segments: chunks.map((text, idx) => ({
        id: makeSegmentId(),
        speaker: prev.mode === 'dual' && idx % 2 === 1 ? 'B' : 'A',
        text,
        emotion: prev.globalEmotion,
        customStyle: '',
        speed: prev.globalSpeed,
        pauseAfterMs: 400,
      })),
    }));
  };

  // "เพิ่มเสียงธรรมชาติ": tags and pauses go inside each segment; no splitting, words unchanged
  const handleNaturalize = async () => {
    setErrorMsg(null);
    setNaturalizeNote(null);
    const targets = state.segments.filter((s) => s.text.trim().length > 0);
    if (targets.length === 0) {
      setErrorMsg(
        locale === 'th'
          ? 'กรุณาพิมพ์หรือพูดข้อความก่อนกดเพิ่มเสียงธรรมชาติ'
          : 'Please enter or dictate a script first.',
      );
      return;
    }

    setIsNaturalizing(true);
    try {
      const resp = await authFetch('/api/tts/naturalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments: targets.map((s) => s.text.trim()),
          language: state.language,
        }),
      });
      const data = (await resp.json()) as {
        segments?: string[];
        unchanged?: number;
        usage?: UsageCostSummary;
        error?: string;
      };
      if (!resp.ok || !Array.isArray(data.segments)) {
        setErrorMsg(data.error || 'Could not add natural sounds.');
        return;
      }
      if (data.usage) {
        onRecordUsageCost({ ...data.usage, action: 'direct' });
      }
      const byId = new Map(targets.map((seg, i) => [seg.id, data.segments?.[i] ?? seg.text]));
      setAutoDirectedFlag(true);
      onChangeState((prev) => ({
        ...prev,
        segments: prev.segments.map((seg) => (byId.has(seg.id) ? { ...seg, text: byId.get(seg.id) ?? seg.text } : seg)),
      }));
      if ((data.unchanged ?? 0) > 0) setNaturalizeNote(t(locale, 'naturalizeKept'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add natural sounds.');
    } finally {
      setIsNaturalizing(false);
    }
  };

  // Only one sound at a time: the player or a voice sample takes over from the script preview
  useEffect(() => {
    if (isPlayerPlaying || previewingVoiceRef) stopQuickPreview();
  }, [isPlayerPlaying, previewingVoiceRef]);

  const stopQuickPreview = () => {
    if (quickPreviewAudioRef.current) {
      quickPreviewAudioRef.current.pause();
      quickPreviewAudioRef.current.currentTime = 0;
    }
    setIsPlayingQuickPreview(false);
    setPreviewProgress(null);
  };

  // Quick listen of the user's actual typed script without saving to History
  type PreviewSegment = {
    speaker: 'A' | 'B';
    text: string;
    emotion: string;
    customStyle: string;
    speed: number;
    pauseAfterMs: number;
  };
  const buildQuickPreviewSegments = (nonEmpty: StudioState['segments']): PreviewSegment[] => {
    let previewSegments: Array<{
      speaker: 'A' | 'B';
      text: string;
      emotion: string;
      customStyle: string;
      speed: number;
      pauseAfterMs: number;
    }>;

    if (state.mode === 'single') {
      // Only the start of the script, so the preview costs little
      const fullText = nonEmpty.map((s) => s.text.trim()).join(' ');
      const snippet = previewSnippet(fullText);
      previewSegments = [
        {
          speaker: 'A',
          text: snippet,
          emotion: state.globalEmotion,
          customStyle: state.globalStyle,
          speed: state.globalSpeed,
          pauseAfterMs: 0,
        },
      ];
    } else if (state.mode === 'segments') {
      const targetSeg =
        nonEmpty.find((s) => s.id === focusedSegmentId) ?? nonEmpty[0];
      previewSegments = [
        {
          speaker: targetSeg.speaker,
          text: previewSnippet(targetSeg.text),
          emotion: targetSeg.emotion,
          customStyle: targetSeg.customStyle,
          speed: targetSeg.speed,
          pauseAfterMs: 0,
        },
      ];
    } else {
      previewSegments = nonEmpty.slice(0, 2).map((s) => ({
        speaker: s.speaker,
        text: previewSnippet(s.text),
        emotion: s.emotion,
        customStyle: s.customStyle,
        speed: s.speed,
        pauseAfterMs: 250,
      }));
    }
    return previewSegments;
  };

  // Credit price labels (spec §5.3): shown before the click, only for paying users
  const priceLabel = (model: string, segs: Array<{ text: string; customStyle?: string }>): string | null => {
    if (!pricing || segs.length === 0) return null;
    // Same count as the server (billableChars): text (pauses at 10 chars/sec) + the style sent with each segment
    const chars = segs.reduce((a, seg) => a + billableTextChars(seg.text.trim()) + (seg.customStyle || state.globalStyle || '').length, 0);
    try {
      return `≈ ${formatCredits(quoteSpeak(pricing, model, chars))}`;
    } catch (err) {
      return (err as { code?: string }).code === 'TEXT_TOO_LONG'
        ? locale === 'th'
          ? `ยาวเกิน ${pricing.maxChars.toLocaleString('en-US')} ตัวอักษร`
          : `Over ${pricing.maxChars.toLocaleString('en-US')} chars`
        : null;
    }
  };
  const nonEmptyForPrice = state.segments.filter((seg) => seg.text.trim().length > 0);
  const generatePrice = priceLabel(state.model, nonEmptyForPrice);
  const estimatedSec = nonEmptyForPrice.length
    ? estimateSpeechSec(
        state.mode === 'single'
          ? [{ text: nonEmptyForPrice.map((seg) => seg.text.trim()).join(' ') }]
          : nonEmptyForPrice.map((seg) => ({ text: seg.text, pauseAfterMs: seg.pauseAfterMs })),
        charsPerSec,
      )
    : 0;
  const quickPreviewPrice =
    nonEmptyForPrice.length > 0
      ? priceLabel(state.mode === 'dual' ? state.model : 'gemini-3.8-flash-lite-tts', buildQuickPreviewSegments(nonEmptyForPrice))
      : null;

  const handleQuickPreviewScript = async () => {
    setErrorMsg(null);
    if (isPlayingQuickPreview) {
      stopQuickPreview();
      return;
    }

    const nonEmpty = state.segments.filter((s) => s.text.trim().length > 0);
    if (nonEmpty.length === 0) {
      setErrorMsg(
        locale === 'th'
          ? 'กรุณาพิมพ์ข้อความอย่างน้อย 1 ประโยคก่อนกดลองฟังเสียง'
          : 'Please enter some text before previewing.',
      );
      return;
    }

    const requestBody = JSON.stringify({
      model: state.mode === 'dual' ? state.model : 'gemini-3.8-flash-lite-tts',
      mode: state.mode === 'dual' ? 'dual' : 'single',
      language: state.language,
      voiceRef: state.voiceRef,
      secondaryVoiceRef: state.secondaryVoiceRef,
      speakerAName: state.speakerAName,
      speakerBName: state.speakerBName,
      ultraHuman: state.ultraHuman,
      globalSpeed: state.globalSpeed,
      globalStyle: state.globalStyle,
      segments: buildQuickPreviewSegments(nonEmpty),
    });

    onStopOtherAudio();
    const audio = quickPreviewAudioRef.current ?? new Audio();
    quickPreviewAudioRef.current = audio;

    if (blockedPreviewRef.current === requestBody) {
      try {
        await audio.play();
        blockedPreviewRef.current = null;
        setIsPlayingQuickPreview(true);
      } catch {
        setErrorMsg(t(locale, 'quickPreviewTapAgain'));
      }
      return;
    }
    blockedPreviewRef.current = null;

    // iPhones only let an element play later if it was started during the tap itself,
    // and the real audio arrives seconds after it
    audio.onended = null;
    audio.onerror = null;
    audio.ontimeupdate = null;
    audio.src = SILENT_WAV;
    void audio.play().catch(() => {});

    setPreviewProgress(null);
    setIsQuickPreviewing(true);
    try {
      const resp = await authFetch('/api/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      });

      const data = (await resp.json()) as SpeakResponsePayload & { error?: string };
      if (!resp.ok) {
        setErrorMsg(data.error || 'Preview generation failed.');
        return;
      }

      if (data.usage) {
        onRecordUsageCost({ ...data.usage, action: 'quick_preview' });
      }

      if (quickPreviewUrlRef.current) {
        URL.revokeObjectURL(quickPreviewUrlRef.current);
      }

      const blob = base64ToBlob(data.audioBase64, data.mimeType || 'audio/wav');
      const url = URL.createObjectURL(blob);
      quickPreviewUrlRef.current = url;
      audio.src = url;
      const total = data.durationSec || 0;
      setPreviewProgress({ current: 0, total });
      audio.ontimeupdate = () =>
        setPreviewProgress({ current: audio.currentTime, total: Number.isFinite(audio.duration) ? audio.duration : total });
      audio.onended = () => {
        setIsPlayingQuickPreview(false);
        setPreviewProgress((p) => (p ? { ...p, current: p.total } : p));
      };
      audio.onerror = () => {
        setIsPlayingQuickPreview(false);
        setPreviewProgress(null);
      };
      onStopOtherAudio(); // something else may have started while this one was being made
      try {
        await audio.play();
      } catch (err) {
        if ((err as { name?: string }).name !== 'NotAllowedError') throw err;
        blockedPreviewRef.current = requestBody;
        setErrorMsg(t(locale, 'quickPreviewTapAgain'));
        return;
      }
      setIsPlayingQuickPreview(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to play script preview right now.',
      );
    } finally {
      setIsQuickPreviewing(false);
    }
  };

  const handleGenerateSpeech = async () => {
    setErrorMsg(null);
    stopQuickPreview();
    const nonEmpty = state.segments.filter((s) => s.text.trim().length > 0);
    if (nonEmpty.length === 0) {
      setErrorMsg(
        locale === 'th'
          ? 'กรุณาพิมพ์ข้อความอย่างน้อย 1 ประโยคก่อนสร้างไฟล์เสียง'
          : 'Please enter text before generating speech.',
      );
      return;
    }

    setIsGenerating(true);
    try {
      const preparedSegments =
        state.mode === 'single'
          ? [
              {
                speaker: 'A' as const,
                text: nonEmpty.map((s) => s.text.trim()).join('\n\n'),
                emotion: state.globalEmotion,
                customStyle: state.globalStyle,
                speed: state.globalSpeed,
                pauseAfterMs: 0,
              },
            ]
          : nonEmpty.map((s) => ({
              speaker: s.speaker,
              text: s.text.trim(),
              emotion: s.emotion,
              customStyle: s.customStyle,
              speed: s.speed,
              pauseAfterMs: s.pauseAfterMs,
            }));

      const fullPreview = preparedSegments.map((s) => s.text).join(' ');
      const cleanTitle = fullPreview
        .replace(/<[^>]+>|\|[^|]+\|/g, '')
        .trim()
        .slice(0, 44);
      const recordId = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const recordTitle = cleanTitle || (locale === 'th' ? 'ผลงานเสียงใหม่' : 'Untitled Recording');
      const voiceName =
        state.mode === 'dual'
          ? `${activeVoiceObj?.name ?? state.voiceRef} + ${secondaryVoiceObj?.name ?? state.secondaryVoiceRef}`
          : activeVoiceObj?.name ?? state.voiceRef;

      const resp = await authFetch('/api/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: state.model,
          mode: state.mode,
          language: state.language,
          voiceRef: state.voiceRef,
          secondaryVoiceRef: state.secondaryVoiceRef,
          speakerAName: state.speakerAName,
          speakerBName: state.speakerBName,
          ultraHuman: state.ultraHuman,
          globalSpeed: state.globalSpeed,
          globalStyle: state.globalStyle,
          segments: preparedSegments,
          // the server stores the result in cloud history (browsers no longer upload)
          saveToHistory: {
            id: recordId,
            title: recordTitle,
            voiceName,
            ...(state.mode === 'dual' && secondaryVoiceObj?.name ? { secondaryVoiceName: secondaryVoiceObj.name } : {}),
            autoDirected: autoDirectedFlag,
          },
        }),
      });

      const data = (await resp.json()) as SpeakResponsePayload & { error?: string };
      if (!resp.ok) {
        setErrorMsg(data.error || 'Speech generation failed.');
        return;
      }

      if (data.usage) {
        onRecordUsageCost({ ...data.usage, action: 'generate' });
      }

      const audioBlob = base64ToBlob(data.audioBase64, data.mimeType || 'audio/wav');

      const record: HistoryRecord = {
        id: data.cloud?.recordId ?? recordId,
        title: recordTitle,
        textPreview: fullPreview,
        mode: state.mode,
        model: state.model,
        language: state.language,
        voiceName,
        voiceRef: state.voiceRef,
        secondaryVoiceName: state.mode === 'dual' ? secondaryVoiceObj?.name : undefined,
        secondaryVoiceRef: state.mode === 'dual' ? state.secondaryVoiceRef : undefined,
        ultraHuman: state.ultraHuman,
        autoDirected: autoDirectedFlag,
        durationSec: data.durationSec,
        fileSizeBytes: data.fileSizeBytes,
        createdAt: Date.now(),
        usage: data.usage ? { ...data.usage, action: 'generate' } : undefined,
        segments: state.segments,
        ...(data.segmentTimes && data.segmentTimes.length === preparedSegments.length
          ? {
              timeline: preparedSegments.map((seg, i) => ({
                text: seg.text,
                startSec: data.segmentTimes![i].startSec,
                endSec: data.segmentTimes![i].endSec,
                ...(data.segmentTimes![i].silences ? { silences: data.segmentTimes![i].silences } : {}),
              })),
            }
          : {}),
        audioBlob,
        ...(data.cloud
          ? {
              storagePath: data.cloud.storagePath,
              audioUrl: data.cloud.audioUrl,
              audioFormat: data.cloud.audioFormat,
              syncedToCloud: true,
            }
          : {}),
      };

      onAudioGenerated(record);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error during speech synthesis.');
    } finally {
      setIsGenerating(false);
    }
  };

  const addSegment = () => {
    const newSeg: ScriptSegment = {
      id: makeSegmentId(),
      speaker:
        state.mode === 'dual' && state.segments[state.segments.length - 1]?.speaker === 'A'
          ? 'B'
          : 'A',
      text: '',
      emotion: state.globalEmotion,
      customStyle: '',
      speed: state.globalSpeed,
      pauseAfterMs: 400,
    };
    onChangeState((prev) => ({ ...prev, segments: [...prev.segments, newSeg] }));
    setFocusedSegmentId(newSeg.id);
  };

  const updateSegment = (id: string, patch: Partial<ScriptSegment>) => {
    onChangeState((prev) => ({
      ...prev,
      segments: prev.segments.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const moveSegment = (index: number, delta: -1 | 1) => {
    onChangeState((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.segments.length) return prev;
      const copy = [...prev.segments];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return { ...prev, segments: copy };
    });
  };

  const removeSegment = (id: string) => {
    onChangeState((prev) => {
      if (prev.segments.length <= 1) return prev;
      return { ...prev, segments: prev.segments.filter((s) => s.id !== id) };
    });
  };

  const micButton = (
    <button
      type="button"
      id="btn-script-mic-record"
      onClick={toggleGeminiMic}
      disabled={isTranscribing}
      title={t(locale, 'micRecord')}
      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
        isRecordingMic
          ? 'bg-[var(--status-danger)] text-white'
          : 'border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] text-[var(--text-primary)] hover:border-[var(--accent)]'
      }`}
    >
      {isTranscribing ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : isRecordingMic ? (
        <Square className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Mic className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
      )}
      <span>
        {isTranscribing ? t(locale, 'micTranscribing') : isRecordingMic ? t(locale, 'micStop') : t(locale, 'micRecord')}
      </span>
    </button>
  );

  const naturalizeButton = (
    <button
      type="button"
      id="btn-naturalize"
      onClick={() => void handleNaturalize().then(closeOptions)}
      disabled={isNaturalizing}
      title={t(locale, 'naturalizeHint')}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:opacity-50 whitespace-nowrap"
    >
      {isNaturalizing ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{isNaturalizing ? t(locale, 'naturalizeRunning') : t(locale, 'naturalizeBtn')}</span>
    </button>
  );

  const ultraHumanToggle = (
    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-primary)]" title={t(locale, 'ultraHumanDesc')}>
      <input
        type="checkbox"
        checked={state.ultraHuman}
        onChange={(e) => onChangeState((prev) => ({ ...prev, ultraHuman: e.target.checked }))}
        className="h-3.5 w-3.5 accent-[var(--accent)]"
      />
      <span>{t(locale, 'ultraHumanTitle')}</span>
    </label>
  );

  const micMeter = (
    isRecordingMic && (
      <div className="flex w-24 items-center gap-1.5">
        <span className="font-mono-num text-[11px] font-semibold text-[var(--status-danger)]">REC</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded bg-[var(--bg-surface-alt)]">
          <div
            className="h-full bg-[var(--accent)] transition-all duration-75"
            style={{ width: `${Math.max(6, micLevel)}%` }}
          />
        </div>
      </div>
    )
  );

  const scriptToolsRow = (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {naturalizeButton}

        {ultraHumanToggle}

        <div className="ml-auto flex items-center gap-2">
          {micMeter}
          {micButton}
        </div>
      </div>
      {naturalizeNote && (
        <p className="text-[11px] text-[var(--text-muted)]">{naturalizeNote}</p>
      )}
    </div>
  );

  const modeTabs = (
    <div
      role="tablist"
      aria-label="Script mode"
      className="grid w-full grid-cols-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5 sm:inline-flex sm:w-auto"
    >
      {(
        [
          ['single', t(locale, 'modeSingle')],
          ['segments', t(locale, 'modeSegments')],
          ['dual', t(locale, 'modeDual')],
        ] as const
      ).map(([m, label]) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={state.mode === m}
          onClick={() => handleModeSwitch(m)}
          className={`truncate rounded px-2 py-1.5 text-center text-xs font-medium transition-colors whitespace-nowrap sm:px-3 ${
            state.mode === m
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const starterButtons = (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleLoadStarter}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
      >
        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{t(locale, 'loadStarter')}</span>
      </button>

      {state.mode === 'single' && (
        <button
          type="button"
          onClick={handleAutoSplit}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
        >
          <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t(locale, 'autoSplit')}</span>
        </button>
      )}
    </div>
  );

  const effectsStrip = (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
      <span className="mr-1 text-xs font-medium text-[var(--text-muted)]">
        {t(locale, 'insertEffect')}
      </span>
      {VOCAL_EFFECT_TAGS.filter((item) => !item.dualOnly || state.mode === 'dual').map(
        (item) => (
          <button
            key={item.tag}
            type="button"
            onClick={() => { insertTagAtCursor(item.tag); closeOptions(); }}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <span className="font-mono-num text-[11px] text-[var(--accent)]">{item.tag}</span>
            <span>{locale === 'th' ? item.labelTh : item.labelEn}</span>
          </button>
        ),
      )}
      {[0.5, 1].map((sec) => (
        <button
          key={sec}
          type="button"
          onClick={() => { insertTagAtCursor(formatPauseTag(sec)); closeOptions(); }}
          className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)] whitespace-nowrap"
        >
          <span className="font-mono-num text-[11px] text-[var(--accent)]">{formatPauseTag(sec)}</span>
        </button>
      ))}
    </div>
  );

  // Phones, one speaker: the emotion sits above the script box, not in the options sheet.
  // The other modes set it on each segment instead.
  const emotionOutside = isCompact && state.mode === 'single';
  const emotionSelect = (className: string) => (
    <select
      id="tts-emotion-select"
      value={state.globalEmotion}
      onChange={(e) => onChangeState((prev) => ({ ...prev, globalEmotion: e.target.value }))}
      className={className}
    >
      {EMOTION_PRESETS.map((em) => (
        <option key={em.id} value={em.id}>
          {locale === 'th' ? em.labelTh : em.labelEn}
        </option>
      ))}
    </select>
  );

  const emotionFields = (
    <div
      id="studio-emotion-strip"
      className="space-y-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
        {!emotionOutside && (
          <div className="space-y-1 sm:col-span-5">
            <label
              htmlFor="tts-emotion-select"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              {t(locale, 'emotionLabel')}
            </label>
            {emotionSelect(
              'h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-sm text-[var(--text-primary)]',
            )}
          </div>
        )}

        <div className="space-y-1 sm:col-span-7">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="tts-global-speed"
              className="font-semibold text-[var(--text-secondary)]"
            >
              {t(locale, 'speedLabel')}
            </label>
            <span className="font-mono-num text-[var(--text-primary)]">
              {state.globalSpeed.toFixed(2)}x
            </span>
          </div>
          <div className="flex h-9 items-center">
            <input
              id="tts-global-speed"
              type="range"
              min={0.7}
              max={1.4}
              step={0.05}
              value={state.globalSpeed}
              onChange={(e) =>
                onChangeState((prev) => ({ ...prev, globalSpeed: Number(e.target.value) }))
              }
              className="studio-range w-full"
            />
          </div>
        </div>
      </div>

      <div className="space-y-1">
        <label
          htmlFor="tts-custom-style"
          className="block text-xs font-semibold text-[var(--text-secondary)]"
        >
          {t(locale, 'customStyleLabel')}
        </label>
        <input
          id="tts-custom-style"
          type="text"
          value={state.globalStyle}
          onChange={(e) =>
            onChangeState((prev) => ({ ...prev, globalStyle: e.target.value }))
          }
          placeholder={t(locale, 'customStylePlaceholder')}
          className="h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
        />
      </div>
    </div>
  );

  const scriptTextarea = (className: string) => (
    <textarea
      id="single-script-textarea"
      ref={(el) => {
        if (state.segments[0]) textareaRefs.current[state.segments[0].id] = el;
      }}
      rows={5}
      value={state.segments[0]?.text ?? ''}
      onFocus={() => state.segments[0] && setFocusedSegmentId(state.segments[0].id)}
      onChange={(e) => {
        const val = e.target.value;
        onChangeState((prev) => ({
          ...prev,
          segments: prev.segments.map((s, idx) => (idx === 0 ? { ...s, text: val } : s)),
        }));
      }}
      placeholder={t(locale, 'scriptPlaceholder')}
      className={className}
    />
  );

  const segmentsEditor = (
    <div className="space-y-3">
      {/* Dual-Speaker Speaker Name Bar */}
      {state.mode === 'dual' && (
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="speaker-a-name"
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
            >
              <Users className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>{t(locale, 'speakerAName')}</span>
            </label>
            <input
              id="speaker-a-name"
              type="text"
              value={state.speakerAName}
              onChange={(e) =>
                onChangeState((prev) => ({ ...prev, speakerAName: e.target.value }))
              }
              className="mt-1 h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label
              htmlFor="speaker-b-name"
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
            >
              <Users className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
              <span>{t(locale, 'speakerBName')}</span>
            </label>
            <input
              id="speaker-b-name"
              type="text"
              value={state.speakerBName}
              onChange={(e) =>
                onChangeState((prev) => ({ ...prev, speakerBName: e.target.value }))
              }
              className="mt-1 h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>
        </div>
      )}

      {/* Segment / Dialogue Rows */}
      <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        {state.segments.map((seg, index) => (
          <div
            key={seg.id}
            className={`space-y-3 p-4 transition-colors ${
              focusedSegmentId === seg.id ? 'bg-[var(--bg-surface)]' : 'bg-[var(--bg-surface)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="font-mono-num text-xs font-semibold text-[var(--text-muted)]">
                  {t(locale, 'segmentLabel')} {index + 1}
                </span>

                {state.mode === 'dual' && (
                  <div
                    role="group"
                    aria-label={`Speaker for segment ${index + 1}`}
                    className="inline-flex rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => updateSegment(seg.id, { speaker: 'A' })}
                      className={`rounded px-2 py-0.5 text-xs font-medium ${
                        seg.speaker === 'A'
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {state.speakerAName || 'A'}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSegment(seg.id, { speaker: 'B' })}
                      className={`rounded px-2 py-0.5 text-xs font-medium ${
                        seg.speaker === 'B'
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {state.speakerBName || 'B'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => moveSegment(index, -1)}
                  disabled={index === 0}
                  aria-label={`${t(locale, 'moveUp')} ${index + 1}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveSegment(index, 1)}
                  disabled={index === state.segments.length - 1}
                  aria-label={`${t(locale, 'moveDown')} ${index + 1}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeSegment(seg.id)}
                  disabled={state.segments.length <= 1}
                  aria-label={`${t(locale, 'removeSegment')} ${index + 1}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--status-danger)] hover:text-[var(--status-danger)] disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <textarea
              ref={(el) => {
                textareaRefs.current[seg.id] = el;
              }}
              rows={2}
              value={seg.text}
              onFocus={() => setFocusedSegmentId(seg.id)}
              onChange={(e) => updateSegment(seg.id, { text: e.target.value })}
              placeholder={t(locale, 'scriptPlaceholder')}
              aria-label={`${t(locale, 'segmentLabel')} ${index + 1} text`}
              className="w-full resize-y rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 py-2 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />

            {/* Per-Segment Emotion, Style Cue, Speed & Pause */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <select
                  value={seg.emotion}
                  aria-label={`${t(locale, 'emotionLabel')} ${index + 1}`}
                  onChange={(e) => updateSegment(seg.id, { emotion: e.target.value })}
                  className="h-8 w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2 text-xs text-[var(--text-primary)]"
                >
                  {EMOTION_PRESETS.map((em) => (
                    <option key={em.id} value={em.id}>
                      {locale === 'th' ? em.labelTh : em.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={seg.customStyle}
                  onChange={(e) => updateSegment(seg.id, { customStyle: e.target.value })}
                  placeholder={
                    locale === 'th' ? 'คำสั่งน้ำเสียงเฉพาะท่อน...' : 'Segment style cue...'
                  }
                  aria-label={`Style cue segment ${index + 1}`}
                  className="h-8 w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div className="flex items-center gap-2 sm:col-span-2">
                <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {seg.speed.toFixed(1)}x
                </span>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.1}
                  value={seg.speed}
                  aria-label={`Speed segment ${index + 1}`}
                  onChange={(e) => updateSegment(seg.id, { speed: Number(e.target.value) })}
                  className="studio-range w-full"
                />
              </div>

              <div className="flex items-center gap-2 sm:col-span-3">
                <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                  {locale === 'th' ? 'พัก' : 'Pause'} {(seg.pauseAfterMs / 1000).toFixed(1)}s
                </span>
                <input
                  type="range"
                  min={0}
                  max={2500}
                  step={100}
                  value={seg.pauseAfterMs}
                  aria-label={`Pause after segment ${index + 1}`}
                  onChange={(e) =>
                    updateSegment(seg.id, { pauseAfterMs: Number(e.target.value) })
                  }
                  className="studio-range w-full"
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addSegment}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(locale, 'addSegmentBtn')}</span>
          </button>

        </div>

        <span className="font-mono-num text-xs text-[var(--text-muted)]">
          {state.segments.length} {t(locale, 'segmentsCount')} · {totalChars}{' '}
          {t(locale, 'characters')}
        </span>
      </div>

      {!isCompact && (
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          {scriptToolsRow}
        </div>
      )}
    </div>
  );

  const previewProgressBar = (
    previewProgress && previewProgress.total > 0 && (
      <div id="quick-preview-player" className="mt-2 flex items-center gap-2">
        <div
          className="h-1.5 w-40 overflow-hidden rounded bg-[var(--bg-surface-alt)]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={Math.round(previewProgress.total)}
          aria-valuenow={Math.round(previewProgress.current)}
        >
          <div
            className="h-full bg-[var(--accent)]"
            style={{ width: `${Math.min(100, (previewProgress.current / previewProgress.total) * 100)}%` }}
          />
        </div>
        <span className="font-mono-num text-[11px]">
          {formatClock(previewProgress.current)} / {formatClock(previewProgress.total)}
        </span>
      </div>
    )
  );

  const quickPreviewButton = (
    <button
      type="button"
      id="btn-quick-preview-script"
      onClick={handleQuickPreviewScript}
      disabled={isQuickPreviewing || isGenerating}
      className={`inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-md border px-4 text-xs font-semibold transition-colors whitespace-nowrap sm:flex-initial disabled:opacity-50 ${
        isPlayingQuickPreview
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
          : 'border-[var(--border-strong)] bg-[var(--bg-surface-alt)] text-[var(--text-primary)] hover:border-[var(--accent)]'
      }`}
    >
      {isQuickPreviewing ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : isPlayingQuickPreview ? (
        <Square className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
      ) : (
        <Volume2 className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
      )}
      <span>
        {isQuickPreviewing
          ? t(locale, 'quickPreviewLoading')
          : isPlayingQuickPreview
            ? t(locale, 'quickPreviewStop')
            : t(locale, 'quickPreviewBtn')}
        {!isQuickPreviewing && !isPlayingQuickPreview && quickPreviewPrice && (
          <span className="font-mono-num opacity-75"> · {quickPreviewPrice}</span>
        )}
      </span>
    </button>
  );

  const errorBox = (
    errorMsg && (
      <div
        role="alert"
        className="rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs leading-relaxed text-[var(--status-danger)]"
      >
        {errorMsg}
      </div>
    )
  );

  const modelField = (
    <div className="space-y-1.5">
      <label
        htmlFor="tts-model-select"
        className="block text-xs font-semibold text-[var(--text-secondary)]"
      >
        {t(locale, 'modelLabel')}
      </label>
      <select
        id="tts-model-select"
        value={state.model}
        onChange={(e) =>
          onChangeState((prev) => ({
            ...prev,
            model: e.target.value as GeminiTtsModelId,
          }))
        }
        className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
      >
        {GEMINI_TTS_MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label} — {locale === 'th' ? m.tierTh : m.tierEn}
          </option>
        ))}
      </select>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        {locale === 'th' ? selectedModelInfo.summaryTh : selectedModelInfo.summaryEn}
      </p>
    </div>
  );

  const languageField = (
    <div className="space-y-1.5">
      <label
        htmlFor="tts-language-select"
        className="block text-xs font-semibold text-[var(--text-secondary)]"
      >
        {t(locale, 'languageLabel')}
      </label>
      <select
        id="tts-language-select"
        value={state.language}
        onChange={(e) =>
          onChangeState((prev) => ({ ...prev, language: e.target.value }))
        }
        className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {locale === 'th' ? lang.labelTh : lang.labelEn}
          </option>
        ))}
      </select>
    </div>
  );

  const costCard = (
    showCostEstimate && (
    <div
      id="cost-estimator-card"
      className="space-y-2.5 border-t border-[var(--border-hairline)] pt-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
          <Coins className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>{t(locale, 'costHeading')}</span>
        </div>
        {costLedger.totalCalls > 0 && (
          <button
            type="button"
            id="btn-reset-cost-ledger"
            onClick={onResetCostLedger}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] transition-colors hover:text-[var(--accent)]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>{t(locale, 'costReset')}</span>
          </button>
        )}
      </div>

      <div className="space-y-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 py-2.5 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[var(--text-muted)]">
            {t(locale, 'costLastCall')}
            {costLedger.lastCall ? ` · ${formatCostAction(costLedger.lastCall.action)}` : ''}
          </span>
          <span className="font-mono-num shrink-0 font-semibold text-[var(--text-primary)]">
            {costLedger.lastCall
              ? costLedger.lastCall.cached
                ? t(locale, 'costCachedFree')
                : `${formatUsd(costLedger.lastCall.estimatedCostUsd)} (${formatThb(costLedger.lastCall.estimatedCostThb)})`
              : `${formatUsd(0)} (${formatThb(0)})`}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 border-t border-[var(--border-hairline)] pt-1.5">
          <span className="truncate text-[var(--text-muted)]">
            {t(locale, 'costThisMonth')} ({costLedger.monthKey} · {costLedger.monthCalls}{' '}
            {t(locale, 'costCallsUnit')})
          </span>
          <span className="font-mono-num shrink-0 font-semibold text-[var(--text-primary)]">
            {formatUsd(costLedger.monthCostUsd)} ({formatThb(costLedger.monthCostThb)})
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 border-t border-[var(--border-hairline)] pt-1.5">
          <span className="text-[var(--text-muted)]">
            {t(locale, 'costTotal')} ({costLedger.totalCalls} {t(locale, 'costCallsUnit')})
          </span>
          <span className="font-mono-num shrink-0 font-semibold text-[var(--accent)]">
            {formatUsd(costLedger.totalCostUsd)} ({formatThb(costLedger.totalCostThb)})
          </span>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
        {t(locale, 'costDisclaimer')}
      </p>
    </div>
    )
  );

  const voicePicker = (
    <VoicePickerModal
      open={voicePickerTarget !== null}
      locale={locale}
      title={
        voicePickerTarget === 'B'
          ? t(locale, 'voicePickerTitleB')
          : t(locale, 'voicePickerTitleA')
      }
      selectedVoiceRef={
        voicePickerTarget === 'B' ? state.secondaryVoiceRef : state.voiceRef
      }
      filteredVoices={filteredVoices}
      voiceFilters={voiceFilters}
      onChangeVoiceFilters={onChangeVoiceFilters}
      onResetVoiceFilters={onResetVoiceFilters}
      favoriteCount={favoriteVoices.length}
      customCount={customVoiceCount}
      favoriteVoiceRefs={favoriteVoiceRefs}
      newlyLoadedVoiceRefs={newlyLoadedVoiceRefs}
      previewingVoiceRef={previewingVoiceRef}
      isLoadingCatalog={isLoadingCatalog}
      isLoadingMoreCatalog={isLoadingMoreCatalog}
      nextPageToken={nextPageToken}
      onLoadMoreCatalog={onLoadMoreCatalog}
      onSelectVoice={(voiceRef) => {
        if (voicePickerTarget === 'B') {
          onChangeState((prev) => ({ ...prev, secondaryVoiceRef: voiceRef }));
        } else {
          onChangeState((prev) => ({ ...prev, voiceRef }));
        }
      }}
      onPreviewVoice={onPreviewVoice}
      onToggleFavoriteVoice={onToggleFavoriteVoice}
      onOpenVoiceLab={onOpenVoiceLab}
      onClose={() => setVoicePickerTarget(null)}
    />
  );


  const pasteFromClipboard = async () => {
    setErrorMsg(null);
    let text = '';
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      setErrorMsg(t(locale, 'pasteBlocked'));
      return;
    }
    if (!text) return;
    const current = state.segments[0]?.text ?? '';
    const isSample = current === STARTER_SCRIPTS.singleTh || current === STARTER_SCRIPTS.singleEn;
    if (state.mode === 'single' && isSample) {
      onChangeState((prev) => ({ ...prev, segments: [{ ...prev.segments[0], text }] }));
    } else {
      appendTextToActiveSegment(text);
    }
  };

  const compactVoiceRow = (target: 'A' | 'B') => {
    const voice = target === 'A' ? activeVoiceObj : secondaryVoiceObj;
    const voiceRef = target === 'A' ? state.voiceRef : state.secondaryVoiceRef;
    const trait = locale === 'th' ? voice?.traitTh : voice?.traitEn;
    return (
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => voice && onPreviewVoice(voice)}
          disabled={!voice || previewingVoiceRef === voiceRef}
          aria-label={`${t(locale, 'previewVoiceBtn')} ${voice?.name ?? voiceRef}`}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] text-[var(--accent)] disabled:opacity-50"
        >
          {previewingVoiceRef === voiceRef ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4 translate-x-px" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          id={`btn-compact-voice-${target.toLowerCase()}`}
          onClick={() => openVoicePicker(target)}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 py-1.5 text-left"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">{voice?.name ?? voiceRef}</span>
            {trait && <span className="block truncate text-xs text-[var(--text-secondary)]">{trait}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-0.5 text-xs font-semibold text-[var(--accent)]">
            {t(locale, 'changeVoice')}
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </button>
      </div>
    );
  };

  if (isCompact) {
    const toolClass =
      'inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-2 text-xs font-semibold text-[var(--text-primary)] disabled:opacity-50';
    return (
      // Header + dock + page padding are subtracted, so in single-speaker mode all three steps fit without scrolling
      <div id="studio-compact" className="flex min-h-[calc(100dvh-5rem-var(--dock-h))] flex-col gap-3">
        <section className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
          <StepTitle step={1} label={t(locale, 'stepVoice')} />
          {compactVoiceRow('A')}
          {state.mode === 'dual' && compactVoiceRow('B')}
        </section>

        <section className="flex flex-1 flex-col gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <StepTitle step={2} label={t(locale, 'stepText')} />
            <div className="flex items-center gap-1 text-xs text-[var(--text-secondary)]">
              {estimatedSec > 0 && (
                <span>
                  {t(locale, 'estimatedLength')} <span className="font-mono-num">{formatClock(estimatedSec)}</span>
                </span>
              )}
              {state.mode === 'single' && totalChars > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeState((prev) => ({ ...prev, segments: [{ ...prev.segments[0], text: '' }] }))
                  }
                  className="-my-2 inline-flex h-11 items-center px-2 font-semibold text-[var(--text-primary)]"
                >
                  {t(locale, 'clearShort')}
                </button>
              )}
            </div>
          </div>

          {emotionOutside && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="tts-emotion-select"
                className="shrink-0 text-xs font-semibold text-[var(--text-secondary)]"
              >
                {t(locale, 'emotionLabel')}
              </label>
              {/* 16px text, for the same iOS zoom reason as the script box */}
              {emotionSelect(
                'h-11 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-base text-[var(--text-primary)]',
              )}
            </div>
          )}

          {state.mode === 'single' ? (
            <div className="relative min-h-24 flex-1 overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] focus-within:border-[var(--accent)]">
              {/* Absolute, so the box shrinks with the screen and long text scrolls inside it. 16px text: iOS Safari zooms the page when a smaller field gets focus */}
              {scriptTextarea(
                'absolute inset-0 h-full w-full resize-none border-0 bg-transparent p-3 text-base leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none',
              )}
            </div>
          ) : (
            segmentsEditor
          )}

          <div className="flex items-center gap-2">
            <button type="button" id="btn-paste" onClick={() => void pasteFromClipboard()} className={toolClass}>
              <ClipboardPaste className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{t(locale, 'pasteBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleGeminiMic()}
              disabled={isTranscribing}
              aria-pressed={isRecordingMic}
              className={isRecordingMic ? toolClass.replace('bg-[var(--bg-surface-alt)]', 'bg-[var(--status-danger)]').replace('text-[var(--text-primary)]', 'text-white') : toolClass}
            >
              {isTranscribing ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : isRecordingMic ? (
                <Square className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              )}
              <span className="truncate">
                {t(locale, isTranscribing ? 'micTranscribing' : isRecordingMic ? 'micStopShort' : 'micShort')}
              </span>
            </button>
            <button type="button" id="btn-open-options" onClick={() => setOptionsOpen(true)} className={toolClass}>
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{t(locale, 'optionsBtn')}</span>
            </button>
          </div>
        </section>

        {naturalizeNote && <p className="text-xs text-[var(--text-secondary)]">{naturalizeNote}</p>}
        {/* Always on screen just above the player, together with any error */}
        <div className="sticky bottom-[calc(var(--dock-h)+0.5rem)] z-20 space-y-2">
          {errorBox}
          <div className="flex gap-2">
            <button
              type="button"
              id="btn-quick-preview-compact"
              onClick={() => void handleQuickPreviewScript()}
              disabled={isQuickPreviewing || isGenerating}
              className={`inline-flex h-13 w-[38%] shrink-0 items-center justify-center gap-2 rounded-lg border px-2 text-sm font-semibold text-[var(--text-primary)] disabled:opacity-70 ${
                isPlayingQuickPreview ? 'border-[var(--accent)] bg-[var(--bg-surface-hover)]' : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
              }`}
            >
              {isQuickPreviewing ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : isPlayingQuickPreview ? (
                <Square className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              )}
              <span className="min-w-0 text-left leading-tight">
                <span className="block">
                  {t(locale, isQuickPreviewing ? 'quickPreviewLoadingShort' : isPlayingQuickPreview ? 'quickPreviewStopShort' : 'quickPreviewShort')}
                </span>
                <span className="font-mono-num block text-[11px] font-normal text-[var(--text-secondary)]">
                  {isPlayingQuickPreview && previewProgress
                    ? `${formatClock(previewProgress.current)} / ${formatClock(previewProgress.total)}`
                    : (quickPreviewPrice ?? t(locale, 'quickPreviewHint'))}
                </span>
              </span>
            </button>
            <button
              type="button"
              id="btn-generate-speech-main"
              onClick={() => void handleGenerateSpeech()}
              disabled={isGenerating}
              className="inline-flex h-13 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-3 text-base font-semibold text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-80"
            >
              {isGenerating ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              )}
              <span aria-live="polite" className="min-w-0 text-left leading-tight">
                <span className="block">{t(locale, isGenerating ? 'generatingBtn' : 'generateShort')}</span>
                {!isGenerating && generatePrice && (
                  <span className="font-mono-num block text-[11px] font-normal opacity-90">{generatePrice}</span>
                )}
              </span>
            </button>
          </div>
        </div>

        {optionsOpen && (
          <BottomSheet title={t(locale, 'optionsBtn')} closeLabel={t(locale, 'optionsDone')} onClose={closeOptions}>
            <div className="space-y-2">
              {emotionFields}
              <div className="flex flex-wrap items-center gap-2">
                {quickPreviewButton}
              </div>
              {previewProgressBar}
              {errorBox}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {naturalizeButton}
                {ultraHumanToggle}
              </div>
              {effectsStrip}
            </div>
            <div className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
              {modeTabs}
              {starterButtons}
            </div>
            <div className="space-y-4 border-t border-[var(--border-hairline)] pt-4">
              {languageField}
              {modelField}
            </div>
            {costCard}
          </BottomSheet>
        )}
        {voicePicker}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* DESKTOP COLLAPSED SETTINGS SUMMARY BAR (shown only on lg+ when right sidebar is collapsed) */}
      {desktopSidebarCollapsed && (
        <div
          id="desktop-collapsed-settings-bar"
          className="hidden items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 lg:col-span-12 lg:flex"
        >
          <div className="flex min-w-0 items-center gap-2.5 text-xs">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span className="truncate font-semibold text-[var(--text-primary)]">
              {selectedModelInfo.label}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="shrink-0 text-[var(--text-secondary)]">
              {locale === 'th' ? selectedLangInfo.labelTh : selectedLangInfo.labelEn}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="truncate font-medium text-[var(--text-primary)]">
              {activeVoiceObj?.name ?? state.voiceRef}
              {state.mode === 'dual' && secondaryVoiceObj ? ` + ${secondaryVoiceObj.name}` : ''}
            </span>
            {showCostEstimate && costLedger.totalCalls > 0 && (
              <>
                <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                <span className="font-mono-num shrink-0 text-[var(--text-muted)]">
                  {formatUsd(costLedger.totalCostUsd)} ({formatThb(costLedger.totalCostThb)})
                </span>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => openVoicePicker('A')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
            >
              <span>{t(locale, 'voicePickerOpenBtn')}</span>
            </button>
            <button
              type="button"
              id="btn-expand-desktop-sidebar"
              onClick={() => setDesktopSidebarCollapsed(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)] whitespace-nowrap"
            >
              <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t(locale, 'expandPanel')}</span>
            </button>
          </div>
        </div>
      )}

      {/* MAIN SCRIPT WORKSTATION (order-2 on narrow/mobile below config bar; order-1 left on desktop) */}
      <div
        className={`order-2 space-y-4 lg:order-1 ${
          desktopSidebarCollapsed ? 'lg:col-span-12' : 'lg:col-span-8'
        }`}
      >
        {/* Mode Switcher + Input Action Toolbar */}
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {modeTabs}

            {starterButtons}
          </div>

          {/* Natural Vocal Effects Insertion Strip */}
          {effectsStrip}
        </div>

        {/* EMOTION, DELIVERY & PACE STRIP (Directly above Script Composer — controls final speech synthesis) */}
        {emotionFields}

        {/* SCRIPT EDITOR AREA */}
        {state.mode === 'single' ? (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="mb-2 flex items-center justify-between">
              <label
                htmlFor="single-script-textarea"
                className="text-xs font-semibold text-[var(--text-secondary)]"
              >
                {t(locale, 'scriptHeading')}
              </label>
              <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
                <span className="font-mono-num">
                  {totalChars} {t(locale, 'characters')}
                </span>
                {totalChars > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeState((prev) => ({
                        ...prev,
                        segments: [{ ...prev.segments[0], text: '' }],
                      }))
                    }
                    className="hover:text-[var(--status-danger)]"
                  >
                    {t(locale, 'clearText')}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] focus-within:border-[var(--accent)]">
              {scriptTextarea('block w-full resize-y border-0 bg-transparent p-3.5 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none')}

              {/* Script tools under the box: natural sounds · human-like mode · mic (far right) */}
              <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
                {scriptToolsRow}
              </div>
            </div>
          </div>
        ) : (
          segmentsEditor
        )}

        {/* Prominent Above-the-Fold Script Listen & Generate Action Bar */}
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-xs text-[var(--text-muted)]">
            <span className="font-medium text-[var(--text-primary)]">
              {activeVoiceObj?.name ?? state.voiceRef}
            </span>
            {state.mode === 'dual' && secondaryVoiceObj && (
              <span> + {secondaryVoiceObj.name}</span>
            )}
            {estimatedSec > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span id="estimated-length">
                  {t(locale, 'estimatedLength')}{' '}
                  <span className="font-mono-num text-[var(--text-primary)]">{formatClock(estimatedSec)}</span>
                </span>
              </>
            )}
            {previewProgressBar}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
            {quickPreviewButton}

            <button
              type="button"
              id="btn-generate-speech-main"
              onClick={handleGenerateSpeech}
              disabled={isGenerating}
              className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-md bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap sm:flex-initial disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {isGenerating ? t(locale, 'generatingBtn') : t(locale, 'generateAndSaveBtn')}
                {!isGenerating && generatePrice && <span className="font-mono-num opacity-80"> · {generatePrice}</span>}
              </span>
            </button>
          </div>
        </div>

        {errorBox}
      </div>

      {/* CONFIG CONSOLE (order-1 TOP collapsible bar on narrow/mobile; order-2 RIGHT collapsible sidebar on desktop) */}
      <aside
        id="studio-config-panel"
        aria-label="Speech configuration"
        className={`order-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:order-2 lg:col-span-4 lg:self-start ${
          desktopSidebarCollapsed ? 'lg:hidden' : ''
        }`}
      >
        {/* Desktop Sidebar Header (>= lg) */}
        <div className="hidden items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-3.5 lg:flex">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>{t(locale, 'settingsPanelTitle')}</span>
          </div>
          <button
            type="button"
            id="btn-collapse-desktop-sidebar"
            onClick={() => setDesktopSidebarCollapsed(true)}
            title={t(locale, 'collapsePanel')}
            aria-label={t(locale, 'collapsePanel')}
            className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-alt)] hover:text-[var(--text-primary)]"
          >
            <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(locale, 'collapsePanel')}</span>
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Gemini TTS Model Selector */}
          {modelField}

          {/* Spoken Language Selector (Single unified language control in Studio) */}
          {languageField}

          {/* Primary Voice Picker Trigger + Inline Heart & Sample Play */}
          <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {t(locale, 'voiceLabel')}
              </span>
              <button
                type="button"
                onClick={onOpenVoiceLab}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {locale === 'th' ? '+ โคลน / คลังเสียง' : '+ Clone / Voice Lab'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                id="btn-open-voice-picker-a"
                onClick={() => openVoicePicker('A')}
                className="flex h-12 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-left transition-colors hover:border-[var(--accent)]"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {activeVoiceObj?.name ?? state.voiceRef}
                  </div>
                  <div className="truncate text-[11px] text-[var(--text-muted)]">
                    {activeVoiceObj
                      ? locale === 'th'
                        ? activeVoiceObj.traitTh
                        : activeVoiceObj.traitEn
                      : t(locale, 'voicePickerOpenBtn')}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => activeVoiceObj && onToggleFavoriteVoice(activeVoiceObj)}
                aria-pressed={activeVoiceFavorited}
                aria-label={
                  activeVoiceObj
                    ? `${activeVoiceFavorited ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')} ${activeVoiceObj.name}`
                    : t(locale, 'favoriteAdd')
                }
                title={activeVoiceFavorited ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')}
                className={`inline-flex h-12 w-10 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  activeVoiceFavorited
                    ? 'border-[var(--status-danger)]/50 bg-[var(--bg-surface-alt)] text-[var(--status-danger)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-muted)] hover:border-[var(--status-danger)]/50 hover:text-[var(--status-danger)]'
                }`}
              >
                <Heart
                  className={`h-4 w-4 ${activeVoiceFavorited ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                onClick={() => activeVoiceObj && onPreviewVoice(activeVoiceObj)}
                disabled={previewingVoiceRef === state.voiceRef}
                aria-label={t(locale, 'previewVoiceBtn')}
                title={t(locale, 'previewVoiceBtn')}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap"
              >
                {previewingVoiceRef === state.voiceRef ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                <span>{t(locale, 'voiceSampleShort')}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>
                {catalogSource === 'api'
                  ? `${t(locale, 'catalogLiveNote')} (${allVoices.length})`
                  : `${t(locale, 'catalogFallbackNote')} (${allVoices.length})`}
              </span>
              {favoriteVoices.length > 0 && (
                <span className="font-mono-num shrink-0 text-[var(--text-secondary)]">
                  ♥ {favoriteVoices.length}
                </span>
              )}
            </div>
          </div>

          {/* Secondary Voice Picker Trigger (Dual-Speaker Mode Only) */}
          {state.mode === 'dual' && (
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--text-secondary)]">
                {t(locale, 'voiceBLabel')}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  id="btn-open-voice-picker-b"
                  onClick={() => openVoicePicker('B')}
                  className="flex h-12 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-left transition-colors hover:border-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {secondaryVoiceObj?.name ?? state.secondaryVoiceRef}
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-muted)]">
                      {secondaryVoiceObj
                        ? locale === 'th'
                          ? secondaryVoiceObj.traitTh
                          : secondaryVoiceObj.traitEn
                        : t(locale, 'voicePickerOpenBtn')}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => secondaryVoiceObj && onToggleFavoriteVoice(secondaryVoiceObj)}
                  aria-pressed={secondaryVoiceFavorited}
                  aria-label={
                    secondaryVoiceObj
                      ? `${secondaryVoiceFavorited ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')} ${secondaryVoiceObj.name}`
                      : t(locale, 'favoriteAdd')
                  }
                  title={secondaryVoiceFavorited ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')}
                  className={`inline-flex h-12 w-10 shrink-0 items-center justify-center rounded-md border transition-colors ${
                    secondaryVoiceFavorited
                      ? 'border-[var(--status-danger)]/50 bg-[var(--bg-surface-alt)] text-[var(--status-danger)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-muted)] hover:border-[var(--status-danger)]/50 hover:text-[var(--status-danger)]'
                  }`}
                >
                  <Heart
                    className={`h-4 w-4 ${secondaryVoiceFavorited ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => secondaryVoiceObj && onPreviewVoice(secondaryVoiceObj)}
                  disabled={previewingVoiceRef === state.secondaryVoiceRef}
                  aria-label={`Preview ${secondaryVoiceObj?.name ?? 'Speaker B'}`}
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap"
                >
                  {previewingVoiceRef === state.secondaryVoiceRef ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 text-[var(--accent)]" />
                  )}
                  <span>{t(locale, 'voiceSampleShort')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Estimated API Cost Tracker (owner/trusted only) */}
          {costCard}
        </div>
      </aside>

      {voicePicker}
    </div>
  );
}
