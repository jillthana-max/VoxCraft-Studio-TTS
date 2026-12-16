import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Heart,
  KeyRound,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  VOICE_CONTEXT_OPTIONS,
  VOICE_LANGUAGE_FILTERS,
  VOICE_PITCH_OPTIONS,
} from '../shared/catalog';
import {
  countActiveVoiceFilters,
  isVoiceFavorited,
  normalizeVoiceRefKey,
} from '../shared/voiceFilter';
import type {
  AppLocale,
  VoiceContext,
  VoiceEntry,
  VoiceFilterState,
  VoicePitch,
} from '../shared/types';
import { convertBlobToWavBase64, formatDuration } from '../utils/audioClient';
import { formatCredits } from '../utils/creditFormat';
import { quoteVoiceCreation, type PricingTable } from '../shared/pricing';
import { VOICE_CLONE_CONSENT_SUMMARY_TH } from '../shared/legal/privacy';
import {
  CLONE_READING_SCRIPTS,
  DEFAULT_CLONE_SCRIPT_LANG,
  cloneErrorText,
  consentPronunciationFor,
  consentStatementFor,
  nextCloneScriptIndex,
  type CloneScriptLang,
} from '../shared/cloneScripts';
import { VOICE_CLONE_CONSENT_VERSION, type LegalStatusPayload } from '../shared/legal/versions';
import { authFetch } from '../utils/firebase';
import { t } from '../utils/i18n';

type VoiceLabSubTab = 'library' | 'import' | 'clone' | 'design';

interface VoiceLabViewProps {
  locale: AppLocale;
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
  favoriteCount: number;
  favoriteVoiceRefs: Set<string>;
  newlyLoadedVoiceRefs: Set<string>;
  onToggleFavoriteVoice: (voice: VoiceEntry) => void;
  selectedVoiceRef: string;
  previewingVoiceRef: string | null;
  onSelectVoice: (voiceRef: string) => void;
  onPreviewVoice: (voice: VoiceEntry) => void;
  onAddCustomVoice: (voice: VoiceEntry) => void;
  onDeleteCustomVoice: (id: string) => void;
  /** Price table for credit labels; null for free roles (owner/trusted). */
  pricing?: PricingTable | null;
  legalStatus?: LegalStatusPayload | null;
  onLegalStatusChange?: (status: LegalStatusPayload) => void;
  onOpenLegal?: (docId: 'terms' | 'privacy') => void;
}

interface AudioCaptureSlotProps {
  label: string;
  locale: AppLocale;
  blob: Blob | null;
  onChange: (blob: Blob | null) => void;
}

function AudioCaptureSlot({ label, locale, blob, onChange }: AudioCaptureSlotProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setPreviewUrl(null);
      setPlaying(false);
      return;
    }
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const startRec = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const recordedBlob = new Blob(chunksRef.current, {
          type: rec.mimeType || 'audio/webm',
        });
        onChange(recordedBlob);
        setRecording(false);
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
      setElapsedSec(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((s) => s + 1);
      }, 1000);
    } catch {
      setError(
        locale === 'th'
          ? 'ไม่สามารถเข้าถึงไมโครโฟนได้ กรุณาอนุญาตสิทธิ์หรืออัปโหลดไฟล์เสียงแทน'
          : 'Microphone access denied. Please allow permission or upload an audio file.',
      );
    }
  };

  const stopRec = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !previewUrl) return;
    if (el.paused) {
      el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[var(--text-primary)]">{label}</span>
        {recording && (
          <span className="font-mono-num text-xs font-medium text-[var(--accent)]">
            REC {formatDuration(elapsedSec)}
          </span>
        )}
        {!recording && blob && (
          <span className="font-mono-num text-xs text-[var(--status-success)]">
            {locale === 'th' ? 'พร้อมใช้งาน' : 'Ready'} ({Math.max(1, Math.round(blob.size / 1024))} KB)
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!recording ? (
          <button
            type="button"
            onClick={startRec}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(locale, 'recordNow')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRec}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--status-danger)] px-3 text-xs font-semibold text-white"
          >
            <Square className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t(locale, 'stopRecording')}</span>
          </button>
        )}

        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]">
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t(locale, 'uploadAudio')}</span>
          <input
            type="file"
            accept="audio/*"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setError(null);
                onChange(file);
              }
            }}
          />
        </label>

        {previewUrl && (
          <>
            <audio ref={audioRef} src={previewUrl} onEnded={() => setPlaying(false)} />
            <button
              type="button"
              onClick={togglePlay}
              aria-label={`Play recorded ${label}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{playing ? (locale === 'th' ? 'หยุด' : 'Pause') : (locale === 'th' ? 'ฟัง' : 'Play')}</span>
            </button>
            <button
              type="button"
              onClick={() => onChange(null)}
              aria-label={`Clear ${label}`}
              className="inline-flex h-9 items-center px-2 text-xs text-[var(--text-muted)] hover:text-[var(--status-danger)]"
            >
              {locale === 'th' ? 'ล้าง' : 'Clear'}
            </button>
          </>
        )}
      </div>

      {error && <p className="text-xs text-[var(--status-danger)]">{error}</p>}
    </div>
  );
}

export function VoiceLabView({
  locale,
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
  favoriteCount,
  favoriteVoiceRefs,
  newlyLoadedVoiceRefs,
  onToggleFavoriteVoice,
  selectedVoiceRef,
  previewingVoiceRef,
  onSelectVoice,
  onPreviewVoice,
  onAddCustomVoice,
  onDeleteCustomVoice,
  pricing = null,
  legalStatus = null,
  onLegalStatusChange,
  onOpenLegal,
}: VoiceLabViewProps) {
  const [subTab, setSubTab] = useState<VoiceLabSubTab>('library');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const newBatchDividerRef = useRef<HTMLDivElement | null>(null);
  const activeFilterCount = countActiveVoiceFilters(voiceFilters);

  useEffect(() => {
    if (newlyLoadedVoiceRefs.size > 0 && newBatchDividerRef.current) {
      newBatchDividerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [newlyLoadedVoiceRefs]);

  // Sync from Gemini Voices API
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Import existing Voice ID state
  const [importName, setImportName] = useState('');
  const [importId, setImportId] = useState('');
  const [importNote, setImportNote] = useState('');
  const [importFeedback, setImportFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Voice Cloning (Replication) state
  const [cloneName, setCloneName] = useState('');
  const [cloneScriptLang, setCloneScriptLang] = useState<CloneScriptLang>(DEFAULT_CLONE_SCRIPT_LANG);
  const [cloneScriptIdx, setCloneScriptIdx] = useState(0);
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [consentBlob, setConsentBlob] = useState<Blob | null>(null);
  const [cloneStore, setCloneStore] = useState(true);
  const [cloneConsentAccepted, setCloneConsentAccepted] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [cloneFeedback, setCloneFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Prompted Voice Design state
  const [designName, setDesignName] = useState('');
  const [designPrompt, setDesignPrompt] = useState('');
  const [designSampleText, setDesignSampleText] = useState('');
  const [designStore, setDesignStore] = useState(true);
  const [designing, setDesigning] = useState(false);
  const [designFeedback, setDesignFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const formatPitchLabel = (pitch?: VoicePitch): string | null => {
    if (pitch === 'low') return t(locale, 'pitchLow');
    if (pitch === 'medium') return t(locale, 'pitchMedium');
    if (pitch === 'high') return t(locale, 'pitchHigh');
    return null;
  };

  const formatContextLabel = (ctx?: VoiceContext): string | null => {
    if (!ctx) return null;
    const found = VOICE_CONTEXT_OPTIONS.find((opt) => opt.id === ctx);
    if (!found) return ctx;
    return locale === 'th' ? found.labelTh : found.labelEn;
  };

  const handleCopy = (voiceRef: string) => {
    navigator.clipboard?.writeText(voiceRef).catch(() => {});
    setCopiedId(voiceRef);
    setTimeout(() => setCopiedId((prev) => (prev === voiceRef ? null : prev)), 1500);
  };

  const handleSyncProjectVoices = async () => {
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const resp = await authFetch('/api/voices');
      const data = await resp.json();
      if (!resp.ok) {
        setSyncFeedback({ type: 'err', text: data.error || 'Could not fetch project voices.' });
        return;
      }
      const fetched: Array<{ voiceRef: string; name: string; kind: 'designed' | 'replicated'; description: string }> =
        data.voices || [];
      let addedCount = 0;
      for (const fv of fetched) {
        const exists = allVoices.some((v) => v.voiceRef === fv.voiceRef);
        if (!exists && fv.voiceRef) {
          onAddCustomVoice({
            id: `api-${fv.voiceRef}`,
            name: fv.name || fv.voiceRef,
            kind: fv.kind,
            voiceRef: fv.voiceRef,
            gender: 'neutral',
            traitEn: fv.kind === 'designed' ? 'Voice Design' : 'Cloned Voice',
            traitTh: fv.kind === 'designed' ? 'เสียงออกแบบ API' : 'เสียงโคลน API',
            descriptionEn: fv.description || `Synced from Gemini project (${fv.voiceRef})`,
            descriptionTh: fv.description || `ซิงก์จากโปรเจกต์ Gemini API (${fv.voiceRef})`,
            createdAt: Date.now(),
          });
          addedCount++;
        }
      }
      setSyncFeedback({
        type: 'ok',
        text:
          locale === 'th'
            ? `ซิงก์สำเร็จ พบเสียงส่วนตัว ${fetched.length} รายการ (เพิ่มใหม่ ${addedCount} รายการ)`
            : `Synced successfully. Found ${fetched.length} custom voices (${addedCount} new).`,
      });
    } catch (err) {
      setSyncFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Network error while syncing voices.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleImportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setImportFeedback(null);
    const cleanName = importName.trim();
    const cleanId = importId.trim().replace(/^voices\//, '');

    if (!cleanName) {
      setImportFeedback({
        type: 'err',
        text: locale === 'th' ? 'กรุณาตั้งชื่อเรียกเสียง' : 'Please enter a display name for this voice.',
      });
      return;
    }
    if (!cleanId || (!cleanId.startsWith('voice_') && !cleanId.startsWith('voicekey_'))) {
      setImportFeedback({
        type: 'err',
        text:
          locale === 'th'
            ? 'รหัส Voice ID ควรขึ้นต้นด้วย voice_ หรือ voicekey_ (เช่น voice_abc123)'
            : 'Voice ID should start with voice_ or voicekey_ (e.g. voice_abc123).',
      });
      return;
    }

    const newVoice: VoiceEntry = {
      id: `custom-${Date.now()}`,
      name: cleanName,
      kind: 'cloned_id',
      voiceRef: cleanId,
      gender: 'neutral',
      traitEn: 'Imported Voice ID',
      traitTh: 'Voice ID นำเข้า',
      descriptionEn: importNote.trim() || `Custom Voice ID (${cleanId})`,
      descriptionTh: importNote.trim() || `รหัสเสียงส่วนตัวที่นำเข้า (${cleanId})`,
      createdAt: Date.now(),
    };
    onAddCustomVoice(newVoice);
    onSelectVoice(cleanId);
    setImportName('');
    setImportId('');
    setImportNote('');
    setImportFeedback({
      type: 'ok',
      text:
        locale === 'th'
          ? `บันทึก "${cleanName}" และเลือกใช้งานในสตูดิโอเรียบร้อยแล้ว!`
          : `Saved "${cleanName}" and set as active voice in Studio!`,
    });
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloneFeedback(null);

    if (!cloneName.trim()) {
      setCloneFeedback({
        type: 'err',
        text: locale === 'th' ? 'กรุณาตั้งชื่อเสียงโคลน' : 'Please enter a name for your cloned voice.',
      });
      return;
    }
    if (!sourceBlob || !consentBlob) {
      setCloneFeedback({
        type: 'err',
        text:
          locale === 'th'
            ? 'กรุณาบันทึกหรืออัปโหลดทั้งเสียงตัวอย่างต้นฉบับและเสียงยืนยันสิทธิ์ให้ครบทั้ง 2 ขั้นตอน'
            : 'Please provide both the reference voice sample and the spoken consent recording.',
      });
      return;
    }
    if (!cloneConsentAccepted) {
      setCloneFeedback({
        type: 'err',
        text:
          locale === 'th'
            ? 'กรุณาติ๊กยอมรับเงื่อนไขการโคลนเสียงและสิทธิ์ในเสียง (PDPA) ก่อนดำเนินการ'
            : 'Please accept the voice-cloning consent terms before proceeding.',
      });
      return;
    }

    setCloning(true);
    try {
      const [src, consent] = await Promise.all([
        convertBlobToWavBase64(sourceBlob),
        convertBlobToWavBase64(consentBlob),
      ]);

      const resp = await authFetch('/api/voices/replicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: cloneName.trim(),
          sourceAudioBase64: src.base64,
          sourceMimeType: src.mimeType,
          consentAudioBase64: consent.base64,
          consentMimeType: consent.mimeType,
          store: cloneStore,
          acceptedVoiceCloneVersion: VOICE_CLONE_CONSENT_VERSION,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        setCloneFeedback({ type: 'err', text: cloneErrorText(data.code, locale) ?? data.error ?? 'Voice cloning request failed.' });
        return;
      }
      if (legalStatus?.needsVoiceCloneAcceptance && onLegalStatusChange) {
        onLegalStatusChange({
          ...legalStatus,
          needsVoiceCloneAcceptance: false,
          accepted: {
            ...legalStatus.accepted,
            voiceCloneVersion: VOICE_CLONE_CONSENT_VERSION,
            voiceCloneAcceptedAtMs: Date.now(),
          },
        });
      }

      const voiceRef = data.voiceRef;
      onAddCustomVoice({
        id: `rep-${Date.now()}`,
        name: data.displayName || cloneName.trim(),
        kind: 'replicated',
        voiceRef,
        gender: 'neutral',
        traitEn: 'Cloned Voice',
        traitTh: 'เสียงโคลนใหม่',
        descriptionEn: `Replicated via Gemini Voices API (${voiceRef})`,
        descriptionTh: `โคลนเสียงผ่าน Gemini Voices API (${voiceRef})`,
        createdAt: Date.now(),
      });
      onSelectVoice(voiceRef);
      setCloneName('');
      setSourceBlob(null);
      setConsentBlob(null);
      setCloneFeedback({
        type: 'ok',
        text:
          locale === 'th'
            ? `โคลนเสียงสำเร็จ! ได้รหัส ${voiceRef} และตั้งเป็นเสียงหลักเรียบร้อยแล้ว`
            : `Cloned voice created! ID: ${voiceRef} (selected as active voice).`,
      });
    } catch (err) {
      setCloneFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unexpected error while cloning voice.',
      });
    } finally {
      setCloning(false);
    }
  };

  const handleDesignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDesignFeedback(null);
    if (!designName.trim() || !designPrompt.trim()) {
      setDesignFeedback({
        type: 'err',
        text:
          locale === 'th'
            ? 'กรุณากรอกชื่อเสียงและคำบรรยายลักษณะเสียงที่ต้องการ'
            : 'Please enter both a voice name and a voice description.',
      });
      return;
    }

    setDesigning(true);
    try {
      const resp = await authFetch('/api/voices/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: designName.trim(),
          prompt: designPrompt.trim(),
          sampleText: designSampleText.trim() || undefined,
          store: designStore,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setDesignFeedback({ type: 'err', text: cloneErrorText(data.code, locale) ?? data.error ?? 'Voice design failed.' });
        return;
      }

      const voiceRef = data.voiceRef;
      onAddCustomVoice({
        id: `des-${Date.now()}`,
        name: data.displayName || designName.trim(),
        kind: 'designed',
        voiceRef,
        gender: 'neutral',
        traitEn: 'Voice Design',
        traitTh: 'ออกแบบด้วยข้อความ',
        descriptionEn: designPrompt.trim(),
        descriptionTh: designPrompt.trim(),
        createdAt: Date.now(),
      });
      onSelectVoice(voiceRef);
      setDesignName('');
      setDesignPrompt('');
      setDesignSampleText('');
      setDesignFeedback({
        type: 'ok',
        text:
          locale === 'th'
            ? `สร้างเสียงออกแบบสำเร็จ! รหัส ${voiceRef}`
            : `Designed custom voice created! ID: ${voiceRef}`,
      });
    } catch (err) {
      setDesignFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unexpected error while designing voice.',
      });
    } finally {
      setDesigning(false);
    }
  };

  const subTabs: Array<{ id: VoiceLabSubTab; label: string }> = [
    { id: 'library', label: t(locale, 'tabLibrary') },
    { id: 'import', label: t(locale, 'tabImportId') },
    { id: 'clone', label: t(locale, 'tabClone') },
    { id: 'design', label: t(locale, 'tabDesign') },
  ];

  return (
    <section aria-labelledby="voicelab-heading" className="space-y-6">
      {/* Header & Sub-tab Segmented Bar */}
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1
            id="voicelab-heading"
            className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]"
          >
            {t(locale, 'voiceLabTitle')}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
            {t(locale, 'voiceLabSubtitle')}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Voice Lab sections"
          className="inline-flex flex-wrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5"
        >
          {subTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Voice Library (2,000+ Gemini Voices + 30 Classic + User Custom/Cloned) */}
      {subTab === 'library' && (
        <div className="space-y-4">
          {/* Search + Quick Actions */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-md">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={voiceFilters.search}
                onChange={(e) => onChangeVoiceFilters({ search: e.target.value })}
                placeholder={t(locale, 'searchVoicesPlaceholder')}
                aria-label={t(locale, 'searchVoicesPlaceholder')}
                className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={voiceFilters.onlyFavorites}
                onClick={() =>
                  onChangeVoiceFilters({ onlyFavorites: !voiceFilters.onlyFavorites })
                }
                className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  voiceFilters.onlyFavorites
                    ? 'border-[var(--status-danger)] bg-[var(--bg-surface-alt)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Heart
                  className={`h-3.5 w-3.5 ${
                    voiceFilters.onlyFavorites || favoriteCount > 0
                      ? 'fill-[var(--status-danger)] text-[var(--status-danger)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {t(locale, 'filterFavorites')}
                  {favoriteCount > 0 ? ` (${favoriteCount})` : ''}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={voiceFilters.onlyCustom}
                onClick={() =>
                  onChangeVoiceFilters({ onlyCustom: !voiceFilters.onlyCustom })
                }
                className={`inline-flex h-9 items-center rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                  voiceFilters.onlyCustom
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t(locale, 'filterCustom')}
              </button>

              {(activeFilterCount > 0 || voiceFilters.search.trim().length > 0) && (
                <button
                  type="button"
                  onClick={onResetVoiceFilters}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text-primary)] whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t(locale, 'resetFilters')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSyncProjectVoices}
                disabled={syncing}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{syncing ? t(locale, 'syncing') : t(locale, 'syncProjectVoices')}</span>
              </button>
            </div>
          </div>

          {/* 4-Filter Control Bar: Gender, Language, Pitch, Use-Case */}
          <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 lg:grid-cols-4">
            <div className="space-y-1">
              <label
                htmlFor="voicelab-filter-gender"
                className="block text-[11px] font-medium text-[var(--text-muted)]"
              >
                {t(locale, 'filterGender')}
              </label>
              <select
                id="voicelab-filter-gender"
                value={voiceFilters.gender}
                onChange={(e) =>
                  onChangeVoiceFilters({
                    gender: e.target.value as VoiceFilterState['gender'],
                  })
                }
                className="h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                <option value="all">{t(locale, 'filterAll')}</option>
                <option value="female">{t(locale, 'filterFemale')}</option>
                <option value="male">{t(locale, 'filterMale')}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="voicelab-filter-language"
                className="block text-[11px] font-medium text-[var(--text-muted)]"
              >
                {t(locale, 'filterLanguage')}
              </label>
              <select
                id="voicelab-filter-language"
                value={voiceFilters.languageCode}
                onChange={(e) =>
                  onChangeVoiceFilters({ languageCode: e.target.value })
                }
                className="h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                {VOICE_LANGUAGE_FILTERS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {locale === 'th' ? opt.labelTh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="voicelab-filter-pitch"
                className="block text-[11px] font-medium text-[var(--text-muted)]"
              >
                {t(locale, 'filterPitch')}
              </label>
              <select
                id="voicelab-filter-pitch"
                value={voiceFilters.pitch}
                onChange={(e) =>
                  onChangeVoiceFilters({
                    pitch: e.target.value as 'all' | VoicePitch,
                  })
                }
                className="h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                {VOICE_PITCH_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {locale === 'th' ? opt.labelTh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="voicelab-filter-context"
                className="block text-[11px] font-medium text-[var(--text-muted)]"
              >
                {t(locale, 'filterContext')}
              </label>
              <select
                id="voicelab-filter-context"
                value={voiceFilters.context}
                onChange={(e) =>
                  onChangeVoiceFilters({
                    context: e.target.value as 'all' | VoiceContext,
                  })
                }
                className="h-9 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                {VOICE_CONTEXT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {locale === 'th' ? opt.labelTh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Result Count & Catalog Source Summary Line */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <div className="flex items-center gap-2">
              <span className="font-mono-num font-medium text-[var(--text-secondary)]">
                {filteredVoices.length}
              </span>
              <span>{t(locale, 'voicesFound')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {catalogSource === 'api'
                  ? t(locale, 'catalogLiveNote')
                  : t(locale, 'catalogFallbackNote')}
              </span>
              {isLoadingCatalog && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" aria-hidden="true" />
              )}
            </div>
          </div>

          {syncFeedback && (
            <p
              className={`rounded-md border px-3.5 py-2.5 text-xs ${
                syncFeedback.type === 'ok'
                  ? 'border-[var(--status-success)] text-[var(--status-success)]'
                  : 'border-[var(--status-danger)] text-[var(--status-danger)]'
              } bg-[var(--bg-surface)]`}
            >
              {syncFeedback.text}
            </p>
          )}

          {filteredVoices.length === 0 && !isLoadingCatalog ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-12 text-center px-4">
              <p className="text-sm text-[var(--text-secondary)]">
                {voiceFilters.onlyFavorites && favoriteCount === 0
                  ? t(locale, 'emptyFavoritesNote')
                  : locale === 'th'
                    ? 'ไม่พบเสียงที่ตรงกับเงื่อนไขตัวกรองที่เลือก'
                    : 'No voices match the current filter combination.'}
              </p>
              <button
                type="button"
                onClick={onResetVoiceFilters}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t(locale, 'resetFilters')}</span>
              </button>
            </div>
          ) : (
            (() => {
              const firstNewIdx = filteredVoices.findIndex((v) =>
                newlyLoadedVoiceRefs.has(normalizeVoiceRefKey(v.voiceRef)),
              );
              const newlyLoadedVisibleCount =
                firstNewIdx >= 0
                  ? filteredVoices.filter((v) =>
                      newlyLoadedVoiceRefs.has(normalizeVoiceRefKey(v.voiceRef)),
                    ).length
                  : 0;

              return (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredVoices.map((voice, idx) => {
                    const isSelected = selectedVoiceRef === voice.voiceRef;
                    const isPreviewing = previewingVoiceRef === voice.voiceRef;
                    const isCustom = voice.kind !== 'prebuilt';
                    const isFav = isVoiceFavorited(favoriteVoiceRefs, voice.voiceRef);
                    const isNewlyLoaded = newlyLoadedVoiceRefs.has(
                      normalizeVoiceRefKey(voice.voiceRef),
                    );
                    const pitchText = formatPitchLabel(voice.pitch);
                    const contextText = formatContextLabel(voice.contexts?.[0]);
                    const langText =
                      voice.languageCode && voice.languageCode !== 'multilingual'
                        ? voice.languageCode
                        : null;

                    return (
                      <Fragment key={voice.id}>
                        {idx === firstNewIdx && newlyLoadedVisibleCount > 0 && (
                          <div
                            ref={newBatchDividerRef}
                            className="col-span-full flex items-center gap-3 py-1.5"
                          >
                            <div className="h-px flex-1 bg-[var(--accent)] opacity-45" />
                            <span className="text-xs font-semibold text-[var(--accent)] whitespace-nowrap">
                              {t(locale, 'newlyLoadedDivider')} (+{newlyLoadedVisibleCount})
                            </span>
                            <div className="h-px flex-1 bg-[var(--accent)] opacity-45" />
                          </div>
                        )}
                        <div
                          data-newly-loaded={isNewlyLoaded ? 'true' : undefined}
                          className={`flex flex-col justify-between gap-3 rounded-lg border p-4 transition-colors ${
                            isSelected
                              ? 'border-[var(--accent)] bg-[var(--bg-surface)]'
                              : isNewlyLoaded
                                ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <h2 className="font-display truncate text-base font-semibold text-[var(--text-primary)]">
                                  {voice.name}
                                </h2>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                                  <span
                                    className={`font-medium ${
                                      isCustom ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {isCustom
                                      ? t(locale, 'myVoicesBadge')
                                      : voice.fromExtendedCatalog
                                        ? 'Gemini 2K+'
                                        : t(locale, 'prebuiltBadge')}
                                  </span>
                                  {isNewlyLoaded && (
                                    <>
                                      <span aria-hidden="true" className="text-[var(--text-muted)]">
                                        ·
                                      </span>
                                      <span className="font-semibold text-[var(--accent)]">
                                        {t(locale, 'newlyLoadedLabel')}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => onToggleFavoriteVoice(voice)}
                                aria-pressed={isFav}
                                aria-label={`${isFav ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')} ${voice.name}`}
                                title={isFav ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')}
                                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isFav
                                    ? 'border-[var(--status-danger)]/50 bg-[var(--bg-surface-alt)] text-[var(--status-danger)]'
                                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-muted)] hover:border-[var(--status-danger)]/50 hover:text-[var(--status-danger)]'
                                }`}
                              >
                                <Heart
                                  className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`}
                                  aria-hidden="true"
                                />
                              </button>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-muted)]">
                              <span>{locale === 'th' ? voice.traitTh : voice.traitEn}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {voice.gender === 'female'
                                  ? t(locale, 'filterFemale')
                                  : voice.gender === 'male'
                                    ? t(locale, 'filterMale')
                                    : 'Custom'}
                              </span>
                              {pitchText && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{pitchText}</span>
                                </>
                              )}
                              {langText && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num">{langText}</span>
                                </>
                              )}
                              {contextText && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{contextText}</span>
                                </>
                              )}
                              {isCustom && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num max-w-[140px] truncate">
                                    {voice.voiceRef}
                                  </span>
                                </>
                              )}
                            </div>

                            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                              {locale === 'th' ? voice.descriptionTh : voice.descriptionEn}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onPreviewVoice(voice)}
                                disabled={isPreviewing}
                                aria-label={`Preview ${voice.name}`}
                                className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-60 whitespace-nowrap"
                              >
                                {isPreviewing ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>
                                  {isPreviewing ? t(locale, 'previewing') : t(locale, 'previewVoiceBtn')}
                                </span>
                              </button>

                              {isCustom && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(voice.voiceRef)}
                                    aria-label={`${t(locale, 'copyId')} ${voice.name}`}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  >
                                    {copiedId === voice.voiceRef ? (
                                      <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteCustomVoice(voice.id)}
                                    aria-label={`${t(locale, 'deleteVoice')} ${voice.name}`}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--status-danger)] hover:text-[var(--status-danger)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => onSelectVoice(voice.voiceRef)}
                              className={`inline-flex h-8 items-center gap-1 rounded px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                                isSelected
                                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                                  : 'border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                              }`}
                            >
                              {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                              <span>{isSelected ? t(locale, 'selectedVoice') : t(locale, 'useVoice')}</span>
                            </button>
                          </div>
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              );
            })()
          )}

          {nextPageToken && !voiceFilters.onlyCustom && !voiceFilters.onlyFavorites && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onLoadMoreCatalog}
                disabled={isLoadingMoreCatalog}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-50"
              >
                {isLoadingMoreCatalog && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>
                  {isLoadingMoreCatalog ? t(locale, 'loadingVoices') : t(locale, 'loadMoreVoices')}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2, 3, 4: Balanced 2-Column Studio Grid with Saved Custom Voices Sidebar */}
      {subTab !== 'library' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            {/* TAB 2: Import Existing Voice ID from Playground */}
            {subTab === 'import' && (
              <form
                onSubmit={handleImportSubmit}
                className="space-y-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
              >
                <div>
                  <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)]">
                    <KeyRound className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{t(locale, 'importIdTitle')}</span>
                  </h2>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">
                    {t(locale, 'importIdDesc')}
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <label
                      htmlFor="import-voice-name"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {t(locale, 'voiceNameField')}
                    </label>
                    <input
                      id="import-voice-name"
                      type="text"
                      value={importName}
                      onChange={(e) => setImportName(e.target.value)}
                      placeholder={locale === 'th' ? 'เช่น เสียงโคลนของฉัน (Studio)' : 'e.g. My Cloned Voice'}
                      className="mt-1.5 h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="import-voice-id"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {t(locale, 'voiceIdField')}
                    </label>
                    <input
                      id="import-voice-id"
                      type="text"
                      value={importId}
                      onChange={(e) => setImportId(e.target.value)}
                      placeholder="voice_abc123def456..."
                      className="font-mono-num mt-1.5 h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="import-voice-note"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {t(locale, 'voiceNoteField')}
                    </label>
                    <input
                      id="import-voice-note"
                      type="text"
                      value={importNote}
                      onChange={(e) => setImportNote(e.target.value)}
                      placeholder={locale === 'th' ? 'โทนเสียงสำหรับทำคลิป YouTube / พอดแคสต์' : 'Voice profile for YouTube & podcasts'}
                      className="mt-1.5 h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                </div>

                {importFeedback && (
                  <p
                    role="status"
                    className={`rounded-md border px-3.5 py-2.5 text-xs ${
                      importFeedback.type === 'ok'
                        ? 'border-[var(--status-success)] text-[var(--status-success)]'
                        : 'border-[var(--status-danger)] text-[var(--status-danger)]'
                    }`}
                  >
                    {importFeedback.text}
                  </p>
                )}

                <button
                  type="submit"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>{t(locale, 'saveVoiceIdBtn')}</span>
                </button>
              </form>
            )}

            {/* TAB 3: Clone New Voice via Gemini Voices API (Voice Replication) */}
            {subTab === 'clone' && (
              <form
                onSubmit={handleCloneSubmit}
                className="space-y-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
              >
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                    {t(locale, 'cloneTitle')}
                  </h2>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">{t(locale, 'cloneDesc')}</p>
                </div>

                <div>
                  <label
                    htmlFor="clone-voice-name"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {t(locale, 'voiceNameField')}
                  </label>
                  <input
                    id="clone-voice-name"
                    type="text"
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder={locale === 'th' ? 'เช่น เสียงของฉัน เวอร์ชัน 1' : 'e.g. My Studio Voice v1'}
                    className="mt-1.5 h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-2.5">
                <div className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-[var(--text-secondary)]">
                      {locale === 'th' ? 'บทสำหรับอ่านตอนอัดเสียงตัวอย่าง' : 'Script to read for your voice sample'}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <div role="group" aria-label={locale === 'th' ? 'ภาษาของบทอ่าน' : 'Script language'} className="flex overflow-hidden rounded-md border border-[var(--border-hairline)] text-[11px]">
                        {(['th', 'en'] as const).map((lang) => (
                          <button
                            key={lang}
                            type="button"
                            aria-pressed={cloneScriptLang === lang}
                            onClick={() => {
                              setCloneScriptLang(lang);
                              setCloneScriptIdx(0);
                            }}
                            className={`px-2.5 py-1 transition-colors ${
                              cloneScriptLang === lang
                                ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {lang === 'th' ? 'ไทย' : 'English'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCloneScriptIdx((i) => nextCloneScriptIndex(cloneScriptLang, i))}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        {locale === 'th' ? 'บทอื่น' : 'Another'}
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-primary)]">
                    {CLONE_READING_SCRIPTS[cloneScriptLang][cloneScriptIdx]}
                  </p>
                  <ul className="mt-2.5 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    {locale === 'th' ? (
                      <>
                        <li>อ่านด้วยน้ำเสียงปกติแบบที่อยากให้เสียงโคลนพูด ไม่ต้องเร่ง ไม่ต้องดัดเสียง ความยาวรวม 10–30 วินาที</li>
                        <li>อัดในห้องเงียบ ไม่มีเพลง เสียงคนอื่น หรือเสียงก้อง และใช้ไมค์กับห้องเดียวกันตอนอัดเสียงยืนยันด้านล่าง</li>
                        <li>อ่านผิดนิดหน่อยไม่เป็นไร พูดต่อไปให้เป็นธรรมชาติ ใช้ภาษาเดียวกับที่จะให้เสียงโคลนพูดบ่อยที่สุด</li>
                      </>
                    ) : (
                      <>
                        <li>Read in your normal voice, the way you want the clone to sound — 10–30 seconds in total.</li>
                        <li>Record in a quiet room with no music, other voices or echo, using the same mic and room as the consent clip below.</li>
                        <li>Small slips are fine; keep going naturally. Use the language the clone will speak most.</li>
                      </>
                    )}
                  </ul>
                </div>
                <AudioCaptureSlot
                  label={t(locale, 'step1Title')}
                  locale={locale}
                  blob={sourceBlob}
                  onChange={setSourceBlob}
                />
                </div>

                <div className="space-y-2.5">
                  <div className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] p-3.5">
                    <p className="text-xs font-medium text-[var(--text-secondary)]">
                      {t(locale, 'consentPromptLabel')}
                    </p>
                    <p className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                      “{consentStatementFor(cloneScriptLang)}”
                    </p>
                    {consentPronunciationFor(cloneScriptLang) && (
                      <p className="mt-1.5 text-sm text-[var(--text-primary)]">
                        <span className="text-xs text-[var(--text-secondary)]">คำอ่าน: </span>
                        {consentPronunciationFor(cloneScriptLang)}
                      </p>
                    )}
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {locale === 'th'
                        ? 'Google ฟังแล้วเทียบกับประโยคนี้ทีละคำ: อ่านให้ครบตรงทุกคำ ไม่เติม "ครับ/ค่ะ" ไม่พูดอย่างอื่นก่อนหรือหลัง พูดชัด ไม่เร็ว และเป็นคนเดียวกับเสียงตัวอย่างด้านบน'
                        : 'Google checks this word for word: read it exactly, add nothing before or after, speak clearly, and use the same speaker as the sample above.'}
                    </p>
                  </div>
                  <AudioCaptureSlot
                    label={t(locale, 'step2Title')}
                    locale={locale}
                    blob={consentBlob}
                    onChange={setConsentBlob}
                  />
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[var(--text-secondary)]">
                    {t(locale, 'storeModeLabel')}
                  </span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setCloneStore(true)}
                      className={`rounded-md border px-3.5 py-2.5 text-left text-xs transition-colors ${
                        cloneStore
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {t(locale, 'storeStateful')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCloneStore(false)}
                      className={`rounded-md border px-3.5 py-2.5 text-left text-xs transition-colors ${
                        !cloneStore
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {t(locale, 'storeStateless')}
                    </button>
                  </div>
                </div>

                {/* BL-040: Explicit voice-cloning consent checkbox */}
                <div className="space-y-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      คำยินยอมการโคลนเสียง (PDPA)
                    </span>
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                      เวอร์ชัน {VOICE_CLONE_CONSENT_VERSION}
                      {legalStatus && !legalStatus.needsVoiceCloneAcceptance ? ' · ยอมรับแล้ว' : ' · ต้องยอมรับใหม่'}
                    </span>
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 leading-relaxed text-[var(--text-secondary)]">
                    <input
                      id="checkbox-voice-clone-consent"
                      type="checkbox"
                      checked={cloneConsentAccepted}
                      onChange={(e) => setCloneConsentAccepted(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <span>{VOICE_CLONE_CONSENT_SUMMARY_TH}</span>
                  </label>
                  {onOpenLegal && (
                    <div className="flex flex-wrap items-center gap-3 pl-6 text-[11px]">
                      <button
                        type="button"
                        onClick={() => onOpenLegal('terms')}
                        className="text-[var(--accent)] underline-offset-4 hover:underline"
                      >
                        อ่านเงื่อนไขการใช้งาน
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenLegal('privacy')}
                        className="text-[var(--accent)] underline-offset-4 hover:underline"
                      >
                        อ่านนโยบายความเป็นส่วนตัว
                      </button>
                    </div>
                  )}
                </div>

                {cloneFeedback && (
                  <p
                    role="status"
                    className={`rounded-md border px-3.5 py-2.5 text-xs leading-relaxed ${
                      cloneFeedback.type === 'ok'
                        ? 'border-[var(--status-success)] text-[var(--status-success)]'
                        : 'border-[var(--status-danger)] text-[var(--status-danger)]'
                    }`}
                  >
                    {cloneFeedback.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={cloning || !cloneConsentAccepted}
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {cloning ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {cloning ? t(locale, 'cloningBtn') : t(locale, 'createCloneBtn')}
                    {!cloning && pricing && <span className="font-mono-num opacity-80"> · {formatCredits(quoteVoiceCreation(pricing, 'clone'))}</span>}
                  </span>
                </button>
              </form>
            )}

            {/* TAB 4: Prompted Voice Design */}
            {subTab === 'design' && (
              <form
                onSubmit={handleDesignSubmit}
                className="space-y-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
              >
                <div>
                  <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)]">
                    <Wand2 className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
                    <span>{t(locale, 'designTitle')}</span>
                  </h2>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">{t(locale, 'designDesc')}</p>
                </div>

                <div>
                  <label
                    htmlFor="design-voice-name"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {t(locale, 'voiceNameField')}
                  </label>
                  <input
                    id="design-voice-name"
                    type="text"
                    value={designName}
                    onChange={(e) => setDesignName(e.target.value)}
                    placeholder={locale === 'th' ? 'เช่น ผู้บรรยายสารคดีโทนอุ่น' : 'e.g. Warm Documentary Narrator'}
                    className="mt-1.5 h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="design-voice-prompt"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {t(locale, 'designPromptField')}
                  </label>
                  <textarea
                    id="design-voice-prompt"
                    rows={4}
                    value={designPrompt}
                    onChange={(e) => setDesignPrompt(e.target.value)}
                    placeholder={t(locale, 'designPromptPlaceholder')}
                    className="mt-1.5 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[
                      {
                        label: locale === 'th' ? 'โทนนักเล่าเรื่องอบอุ่น' : 'Warm Storyteller',
                        prompt:
                          'A warm, gentle 32-year-old narrator with soft breathy resonance, unhurried studio pacing, and empathetic closeness.',
                      },
                      {
                        label: locale === 'th' ? 'โทนพิธีกรพอดแคสต์สดใส' : 'Upbeat Podcast Host',
                        prompt:
                          'An energetic, bright young adult host with crisp articulation, friendly conversational warmth, and natural smiles.',
                      },
                      {
                        label: locale === 'th' ? 'โทนทุ้มลึกสไตล์ภาพยนตร์' : 'Cinematic Deep Baritone',
                        prompt:
                          'A rich, resonant deep baritone voice with velvety texture, poised calm authority, and subtle dramatic gravitas.',
                      },
                    ].map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => setDesignPrompt(tpl.prompt)}
                        className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    id="design-store-toggle"
                    type="checkbox"
                    checked={designStore}
                    onChange={(e) => setDesignStore(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <label htmlFor="design-store-toggle" className="text-xs text-[var(--text-secondary)]">
                    {t(locale, 'storeStateful')}
                  </label>
                </div>

                {designFeedback && (
                  <p
                    role="status"
                    className={`rounded-md border px-3.5 py-2.5 text-xs leading-relaxed ${
                      designFeedback.type === 'ok'
                        ? 'border-[var(--status-success)] text-[var(--status-success)]'
                        : 'border-[var(--status-danger)] text-[var(--status-danger)]'
                    }`}
                  >
                    {designFeedback.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={designing}
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {designing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {designing ? t(locale, 'designingBtn') : t(locale, 'createDesignBtn')}
                    {!designing && pricing && <span className="font-mono-num opacity-80"> · {formatCredits(quoteVoiceCreation(pricing, 'design'))}</span>}
                  </span>
                </button>
              </form>
            )}
          </div>

          {/* Right Sidebar: My Saved Custom Voices & Voice ID Guide */}
          <aside className="space-y-4 lg:col-span-5">
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  {locale === 'th' ? 'เสียงส่วนตัว & Voice ID ที่บันทึกไว้' : 'Saved Custom Voices & Voice IDs'}
                </h3>
                <button
                  type="button"
                  onClick={handleSyncProjectVoices}
                  disabled={syncing}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{locale === 'th' ? 'ซิงก์ API' : 'Sync API'}</span>
                </button>
              </div>

              {allVoices.filter((v) => v.kind !== 'prebuilt').length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {locale === 'th'
                    ? 'ยังไม่มีเสียงส่วนตัวที่บันทึกไว้ เมื่อคุณนำเข้า Voice ID จาก Playground หรือสร้างเสียงโคลน/ออกแบบใหม่ รายการทั้งหมดจะปรากฏที่นี่และพร้อมให้เลือกใช้ในหน้าสตูดิโอทันที'
                    : 'No saved custom voices yet. Once you import a Playground Voice ID or create a cloned/designed voice, it will appear here and in the Studio selector.'}
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
                  {allVoices
                    .filter((v) => v.kind !== 'prebuilt')
                    .map((voice) => {
                      const isSelected = selectedVoiceRef === voice.voiceRef;
                      return (
                        <div
                          key={voice.id}
                          className="flex items-center justify-between gap-2 py-3"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                              {voice.name}
                            </p>
                            <p className="font-mono-num truncate text-xs text-[var(--text-muted)]">
                              {voice.voiceRef}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPreviewVoice(voice)}
                              aria-label={`Preview ${voice.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectVoice(voice.voiceRef)}
                              className={`h-7 rounded px-2.5 text-xs font-medium ${
                                isSelected
                                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                                  : 'border border-[var(--border-strong)] text-[var(--text-primary)]'
                              }`}
                            >
                              {isSelected ? t(locale, 'selectedVoice') : t(locale, 'useVoice')}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteCustomVoice(voice.id)}
                              aria-label={`${t(locale, 'deleteVoice')} ${voice.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--status-danger)] hover:text-[var(--status-danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                {locale === 'th' ? 'เคล็ดลับการอัดเสียงโคลนให้เนียนเหมือนจริง' : 'Tips for Studio-Grade Voice Replication'}
              </h3>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                <li>
                  01.{' '}
                  {locale === 'th'
                    ? 'ใช้ไมโครโฟนในห้องที่เงียบ ไม่มีเสียงพัดลมหรือเสียงก้อง ความยาวตัวอย่าง 15–25 วินาที'
                    : 'Record 15–25 seconds in a quiet room free of background hum or reverb.'}
                </li>
                <li>
                  02.{' '}
                  {locale === 'th'
                    ? 'เสียงตัวอย่างและเสียงอ่านข้อความยืนยันสิทธิ์ (Consent Audio) ต้องเป็นเสียงของบุคคลเดียวกันและพูดด้วยน้ำเสียงธรรมชาติ'
                    : 'Both the reference clip and the spoken consent statement must be recorded by the same speaker.'}
                </li>
                <li>
                  03.{' '}
                  {locale === 'th'
                    ? 'เมื่อใช้งาน Custom Voice ID แนะนำให้เลือกโมเดล Gemini 3.8 Flash TTS เพื่อรองรับอารมณ์และแท็ก <breath> ได้เต็มรูปแบบ'
                    : 'Pair custom Voice IDs with Gemini 3.8 Flash TTS for full emotional direction and <breath> vocal bursts.'}
                </li>
              </ul>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
