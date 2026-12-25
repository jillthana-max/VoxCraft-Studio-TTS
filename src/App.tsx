import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Globe, Moon, Radio, Sun } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { BotHistoryView } from './components/BotHistoryView';
import { HistoryView } from './components/HistoryView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { SaveFilePrompt } from './components/SaveFilePrompt';
import { StudioPlayerBar } from './components/StudioPlayerBar';
import { StudioView, type StudioState } from './components/StudioView';
import { TopBar } from './components/TopBar';
import { CreditsView } from './components/CreditsView';
import { ApiKeysView } from './components/ApiKeysView';
import { InsufficientCreditsModal } from './components/InsufficientCreditsModal';
import { AdminView } from './components/AdminView';
import { LegalDocumentModal } from './components/LegalDocumentModal';
import { LegalAcceptanceModal } from './components/LegalAcceptanceModal';
import { SettingsModal } from './components/SettingsModal';
import { LEGAL_TERMS_VERSION, type LegalStatusPayload } from './shared/legal/versions';
import {
  CREDITS_CHANGED_EVENT,
  INSUFFICIENT_CREDITS_EVENT,
  fetchCredits,
  type CreditsState,
} from './utils/creditsApi';
import type { ClientRole } from './shared/types';
import { COMPACT_QUERY, useMediaQuery } from './hooks/useMediaQuery';
import { VoiceLabView } from './components/VoiceLabView';
import {
  PREBUILT_GEMINI_VOICES,
  STARTER_SCRIPTS,
  SUPPORTED_LANGUAGES,
  getVoicePreviewCacheKey,
} from './shared/catalog';
import {
  appendNewCatalogVoices,
  DEFAULT_VOICE_FILTERS,
  filterVoices,
  mergeVoiceLists,
  normalizeVoiceRefKey,
  toggleFavoriteVoiceList,
} from './shared/voiceFilter';
import {
  applyUsageToCostLedger,
  createEmptyCostLedger,
  estimateUsageCost,
} from './shared/costUtils';
import {
  mergeHistoryRecords,
  mergeSavedVoiceLists,
} from './shared/cloudHelpers';
import type {
  AppLocale,
  CostLedger,
  GeminiTtsModelId,
  HistoryRecord,
  StudioPreferences,
  StudioTab,
  StudioTheme,
  UsageCostSummary,
  VoiceEntry,
  VoiceFilterState,
} from './shared/types';
import type { BotHistoryRecord, BotHistoryResponse } from './server/botArchiveUtils';
import {
  downloadBlob,
  downloadRecordMp3,
  sanitizeFilename,
} from './utils/audioClient';
import {
  deleteCloudCustomVoice,
  deleteCloudFavoriteVoice,
  deleteCloudRecording,
  loadCloudStudioState,
  saveCloudCostLedger,
  saveCloudPreferences,
  upsertCloudCustomVoice,
  upsertCloudFavoriteVoice,
} from './utils/cloudSync';
import {
  auth,
  authFetch,
  signInWithGoogle,
  signInWithUsername,
  signOutUser,
  syncOwnerProfile,
} from './utils/firebase';
import { accountDisplayName, isLoginEmail, normalizeUsername, signInErrorKey } from './shared/loginAccount';
import { calibrateCharsPerSec } from './shared/subtitles';
import { t } from './utils/i18n';
import {
  clearAllHistory,
  deleteHistoryRecord,
  getCachedPreview,
  listHistoryRecords,
  loadCostLedger,
  loadCustomVoices,
  loadFavoriteVoices,
  loadPreferences,
  saveCostLedger,
  saveCustomVoices,
  saveFavoriteVoices,
  saveHistoryRecord,
  savePreferences,
  setCachedPreview,
} from './utils/storage';

export default function App() {
  const [prefs, setPrefs] = useState<StudioPreferences>(() => loadPreferences());
  const [authStatus, setAuthStatus] = useState<
    'checking' | 'unauthenticated' | 'unauthorized' | 'authorized'
  >('checking');
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<'google' | 'password' | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const isCompact = useMediaQuery(COMPACT_QUERY);
  const handleTabChange = (tab: StudioTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0 });
  };
  const [role, setRole] = useState<ClientRole | null>(null);
  const [legalStatus, setLegalStatus] = useState<LegalStatusPayload | null>(null);
  const [openLegalDoc, setOpenLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [credits, setCredits] = useState<CreditsState | null>(null);
  const [creditAlert, setCreditAlert] = useState<{ required: number; balance: number } | null>(null);
  const [customVoices, setCustomVoices] = useState<VoiceEntry[]>(() => loadCustomVoices());
  const [favoriteVoices, setFavoriteVoices] = useState<VoiceEntry[]>(() => loadFavoriteVoices());
  const [costLedger, setCostLedger] = useState<CostLedger>(() => loadCostLedger());
  const [newlyLoadedVoiceRefs, setNewlyLoadedVoiceRefs] = useState<Set<string>>(() => new Set());
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  // Speaking rate measured from the last 30 recordings, for Studio's length estimate
  const charsPerSec = useMemo(
    () =>
      calibrateCharsPerSec(
        history.slice(0, 30).map((r) => ({
          text: (r.timeline?.map((x) => x.text) ?? r.segments.map((x) => x.text)).join(' '),
          durationSec: r.durationSec,
        })),
      ),
    [history],
  );
  const [activeTrack, setActiveTrack] = useState<HistoryRecord | null>(null);
  const [autoPlaySignal, setAutoPlaySignal] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // Bot History & Cost Archive state (Owner-Only)
  const [botHistoryData, setBotHistoryData] = useState<BotHistoryResponse | null>(null);
  const [botHistoryLoading, setBotHistoryLoading] = useState(false);
  const [botHistoryError, setBotHistoryError] = useState<string | null>(null);
  const [botAudioLoadingId, setBotAudioLoadingId] = useState<string | null>(null);
  const [botDownloadingId, setBotDownloadingId] = useState<string | null>(null);
  const botAudioCacheRef = useRef<Map<string, Blob>>(new Map());

  // Voice preview audio state
  const [previewingVoiceRef, setPreviewingVoiceRef] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Shared 4-filter voice catalog state (Gender, Language, Pitch, Use-Case)
  const [voiceFilters, setVoiceFilters] = useState<VoiceFilterState>(DEFAULT_VOICE_FILTERS);
  const [extendedVoices, setExtendedVoices] = useState<VoiceEntry[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [isLoadingMoreCatalog, setIsLoadingMoreCatalog] = useState(false);
  const [catalogSource, setCatalogSource] = useState<'api' | 'classic'>('classic');
  const catalogCacheRef = useRef<
    Map<string, { voices: VoiceEntry[]; nextPageToken: string | null; source: 'api' | 'classic' }>
  >(new Map());
  const knownExtendedMapRef = useRef<Map<string, VoiceEntry>>(new Map());

  const [studioState, setStudioState] = useState<StudioState>(() => ({
    mode: 'single',
    model: prefs.defaultModel,
    language: prefs.defaultLanguage,
    voiceRef: prefs.defaultVoiceRef,
    secondaryVoiceRef: 'Puck',
    speakerAName: 'Host',
    speakerBName: 'Guest',
    ultraHuman: true,
    globalEmotion: 'natural',
    globalStyle: '',
    globalSpeed: 1.0,
    segments: [
      {
        id: 'seg-initial',
        speaker: 'A',
        text: STARTER_SCRIPTS.singleTh,
        emotion: 'natural',
        customStyle: '',
        speed: 1.0,
        pauseAfterMs: 0,
      },
    ],
  }));

  const cloudHydratedRef = useRef(false);
  const lastSavedPrefsJsonRef = useRef<string>('');

  // Apply theme & document lang immediately + debounced Cloud Preferences sync
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    // Browser/status bar follows the top bar colour of the chosen theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim());
    document.documentElement.lang = prefs.locale;
    savePreferences(prefs);

    if (!cloudHydratedRef.current || authStatus !== 'authorized' || !authUser?.uid) {
      return;
    }

    const serialized = JSON.stringify(prefs);
    if (serialized === lastSavedPrefsJsonRef.current) return;

    const timer = window.setTimeout(() => {
      lastSavedPrefsJsonRef.current = serialized;
      void saveCloudPreferences(authUser.uid, prefs).catch(() => {});
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [prefs, authStatus, authUser]);

  // Subscribe to Firebase Auth & verify allowlist authorization on server
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setAuthUser(user);
      setAuthError(null);

      if (!user) {
        cloudHydratedRef.current = false;
        setLegalStatus(null);
        setSettingsOpen(false);
        setAuthStatus('unauthenticated');
        return;
      }

      setAuthStatus('checking');
      try {
        const resp = await authFetch('/api/auth/me');
        if (!active) return;
        if (resp.ok) {
          // A new/changed vcRole claim only reaches Firestore/Storage rules after a token refresh
          const me = (await resp.json().catch(() => ({}))) as {
            role?: ClientRole | null;
            claimsUpdated?: boolean;
            refreshToken?: boolean;
            claimSyncFailed?: boolean;
            legal?: LegalStatusPayload | null;
          };
          if (me.claimSyncFailed) {
            console.error('[auth] The server could not set your access role; cloud history may not load.');
          }
          if (me.refreshToken || me.claimsUpdated) {
            await user.getIdToken(true).catch(() => undefined);
          }
          if (!active) return;
          setRole(me.role ?? null);
          setLegalStatus(me.legal ?? null);
          setAuthStatus('authorized');
          try {
            // Ensure /users/{uid} exists first (required by Firestore Master Gate rules)
            await syncOwnerProfile(user);
            const [cloud, localHistory] = await Promise.all([
              loadCloudStudioState(user.uid),
              listHistoryRecords().catch(() => [] as HistoryRecord[]),
            ]);
            if (!active) return;

            // 1. Preferences
            if (cloud.preferences) {
              lastSavedPrefsJsonRef.current = JSON.stringify(cloud.preferences);
              setPrefs(cloud.preferences);
              setStudioState((prev) => ({
                ...prev,
                model: cloud.preferences!.defaultModel,
                language: cloud.preferences!.defaultLanguage,
                voiceRef: cloud.preferences!.defaultVoiceRef,
              }));
            } else {
              const localPrefs = loadPreferences();
              lastSavedPrefsJsonRef.current = JSON.stringify(localPrefs);
              void saveCloudPreferences(user.uid, localPrefs).catch(() => {});
            }

            // 2. Cumulative + Monthly Cost Ledger
            const localLedger = loadCostLedger();
            if (cloud.costLedger && cloud.costLedger.totalCalls >= localLedger.totalCalls) {
              setCostLedger(cloud.costLedger);
            } else if (localLedger.totalCalls > 0) {
              setCostLedger(localLedger);
              void saveCloudCostLedger(user.uid, localLedger).catch(() => {});
            } else if (cloud.costLedger) {
              setCostLedger(cloud.costLedger);
            }

            // 3. Favorite Voices (merge cloud + local, migrate any local-only once)
            const localFavs = loadFavoriteVoices();
            const cloudFavKeys = new Set(cloud.favorites.map((v) => normalizeVoiceRefKey(v.voiceRef)));
            const mergedFavs = mergeSavedVoiceLists(cloud.favorites, localFavs);
            setFavoriteVoices(mergedFavs);
            for (const lv of localFavs) {
              if (!cloudFavKeys.has(normalizeVoiceRefKey(lv.voiceRef))) {
                void upsertCloudFavoriteVoice(user.uid, lv).catch(() => {});
              }
            }

            // 4. Custom / Cloned Voices (merge cloud + local, migrate any local-only once)
            const localCustom = loadCustomVoices();
            const cloudCustomKeys = new Set(
              cloud.customVoices.map((v) => normalizeVoiceRefKey(v.voiceRef)),
            );
            const mergedCustom = mergeSavedVoiceLists(cloud.customVoices, localCustom);
            setCustomVoices(mergedCustom);
            for (const cv of localCustom) {
              if (!cloudCustomKeys.has(normalizeVoiceRefKey(cv.voiceRef))) {
                void upsertCloudCustomVoice(user.uid, cv).catch(() => {});
              }
            }

            // 5. Recordings History (merge local IndexedDB blobs with Firebase Storage cloud records)
            const mergedHistory = mergeHistoryRecords(localHistory, cloud.recordings);
            setHistory(mergedHistory);
            if (mergedHistory.length > 0) {
              setActiveTrack((curr) => curr ?? mergedHistory[0]);
            }

            cloudHydratedRef.current = true;
          } catch {
            // Keep working with local state even if cloud sync encounters a transient error
            cloudHydratedRef.current = true;
          }
        } else if (resp.status === 403) {
          setAuthStatus('unauthorized');
        } else {
          setAuthStatus('unauthenticated');
        }
      } catch {
        if (!active) return;
        setAuthStatus('unauthenticated');
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn('google');
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user') && !msg.includes('cancelled-popup-request')) {
        setAuthError(
          prefs.locale === 'th'
            ? 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้ กรุณาอนุญาตป๊อปอัปและลองใหม่อีกครั้ง'
            : 'Unable to sign in with Google. Please allow popups and try again.',
        );
      }
    } finally {
      setIsSigningIn(null);
    }
  };

  const handlePasswordSignIn = async (rawUsername: string, password: string) => {
    setAuthError(null);
    const username = normalizeUsername(rawUsername);
    if (!username) {
      setAuthError(t(prefs.locale, 'authErrWrongPassword'));
      return;
    }
    setIsSigningIn('password');
    try {
      await signInWithUsername(username, password);
    } catch (err) {
      setAuthError(t(prefs.locale, signInErrorKey((err as { code?: string }).code)));
    } finally {
      setIsSigningIn(null);
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    setSettingsOpen(false);
    setLegalStatus(null);
    // The player remounts at the next sign-in; an old signal would replay the last recording by itself
    setIsPlaying(false);
    setAutoPlaySignal(0);
    setActiveTab('studio');
    await signOutUser();
    setAuthStatus('unauthenticated');
  };

  const handleAccountDeleted = async () => {
    setSettingsOpen(false);
    setHistory([]);
    setActiveTrack(null);
    setIsPlaying(false);
    setCustomVoices([]);
    setFavoriteVoices([]);
    setCostLedger(createEmptyCostLedger());
    setCredits(null);
    setLegalStatus(null);
    await clearAllHistory().catch(() => {});
    saveCustomVoices([]);
    saveFavoriteVoices([]);
    saveCostLedger(createEmptyCostLedger());
    await signOutUser().catch(() => {});
    setAuthStatus('unauthenticated');
  };

  // Persist custom voices
  useEffect(() => {
    saveCustomVoices(customVoices);
  }, [customVoices]);

  // Persist favorite voices
  useEffect(() => {
    saveFavoriteVoices(favoriteVoices);
  }, [favoriteVoices]);

  // Persist estimated cost ledger
  useEffect(() => {
    saveCostLedger(costLedger);
  }, [costLedger]);

  const handleRecordUsageCost = (usage: UsageCostSummary) => {
    setCostLedger((prev) => {
      const next = applyUsageToCostLedger(prev, usage);
      if (authUser?.uid && cloudHydratedRef.current) {
        void saveCloudCostLedger(authUser.uid, next).catch(() => {});
      }
      return next;
    });
  };

  const handleResetCostLedger = () => {
    const reset = createEmptyCostLedger();
    setCostLedger(reset);
    if (authUser?.uid && cloudHydratedRef.current) {
      void saveCloudCostLedger(authUser.uid, reset).catch(() => {});
    }
  };

  // Load IndexedDB history on boot
  useEffect(() => {
    listHistoryRecords()
      .then((records) => {
        setHistory(records);
        if (records.length > 0) {
          setActiveTrack((curr) => curr ?? records[0]);
        }
      })
      .catch(() => {});
  }, []);

  const fetchBotHistory = async (forceCleanup = false) => {
    setBotHistoryLoading(true);
    setBotHistoryError(null);
    try {
      const url = forceCleanup ? '/api/bot/history?cleanup=1' : '/api/bot/history';
      const resp = await authFetch(url);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setBotHistoryError(data.error || 'Failed to load bot history.');
        return;
      }
      setBotHistoryData(data as BotHistoryResponse);
    } catch (err) {
      setBotHistoryError(err instanceof Error ? err.message : 'Failed to load bot history.');
    } finally {
      setBotHistoryLoading(false);
    }
  };

  // Load bot history once authorized and whenever switching to the Bot History tab
  // Bot history is owner-only on the server; other roles would just get 403s
  useEffect(() => {
    if (authStatus !== 'authorized' || role !== 'owner' || legalStatus?.needsAppAcceptance) return;
    void fetchBotHistory(false);
  }, [authStatus, role, legalStatus?.needsAppAcceptance]);

  useEffect(() => {
    if (authStatus === 'authorized' && role === 'owner' && activeTab === 'bot' && !legalStatus?.needsAppAcceptance) {
      void fetchBotHistory(false);
    }
  }, [authStatus, role, activeTab, legalStatus?.needsAppAcceptance]);

  const fetchBotAudioBlob = async (rec: BotHistoryRecord): Promise<Blob | null> => {
    const cached = botAudioCacheRef.current.get(rec.id);
    if (cached) return cached;
    const resp = await authFetch(`/api/bot/history/${encodeURIComponent(rec.id)}/audio`);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    botAudioCacheRef.current.set(rec.id, blob);
    return blob;
  };

  const handlePlayBotRecord = async (rec: BotHistoryRecord) => {
    setBotHistoryError(null);
    setBotAudioLoadingId(rec.id);
    try {
      const blob = await fetchBotAudioBlob(rec);
      if (!blob) {
        setBotHistoryError(
          prefs.locale === 'th'
            ? 'ไม่พบไฟล์เสียงของบอท (อาจถูกลบหรือหมดอายุเกิน 30 วันแล้ว)'
            : 'Bot audio file is no longer available.',
        );
        return;
      }
      const playableRecord: HistoryRecord = {
        id: rec.id,
        title: `[Bot] ${rec.title}`,
        textPreview: rec.textPreview || rec.text,
        mode: 'single',
        model: (rec.modelUsed || 'gemini-3.8-flash-tts') as GeminiTtsModelId,
        language: rec.language || 'auto',
        voiceName: rec.voiceUsed,
        voiceRef: rec.voiceUsed,
        ultraHuman: true,
        autoDirected: false,
        durationSec: rec.durationSec,
        fileSizeBytes: rec.fileSizeBytes,
        createdAt: rec.createdAtMs,
        segments: [],
        usage: rec.usage,
        audioFormat: rec.format,
        audioBlob: blob,
      };
      setActiveTrack(playableRecord);
      setAutoPlaySignal((n) => n + 1);
    } catch (err) {
      setBotHistoryError(err instanceof Error ? err.message : 'Unable to play bot audio.');
    } finally {
      setBotAudioLoadingId((curr) => (curr === rec.id ? null : curr));
    }
  };

  const handleDownloadBotRecord = async (rec: BotHistoryRecord) => {
    setBotHistoryError(null);
    setBotDownloadingId(rec.id);
    try {
      const blob = await fetchBotAudioBlob(rec);
      if (!blob) {
        setBotHistoryError(
          prefs.locale === 'th'
            ? 'ไม่สามารถดาวน์โหลดไฟล์เสียงของบอทได้'
            : 'Unable to download bot audio.',
        );
        return;
      }
      const ext = rec.format === 'wav' ? 'wav' : 'mp3';
      const filename = `bot_${sanitizeFilename(rec.title)}_${sanitizeFilename(rec.voiceUsed)}.${ext}`;
      downloadBlob(blob, filename);
    } catch (err) {
      setBotHistoryError(err instanceof Error ? err.message : 'Unable to download bot audio.');
    } finally {
      setBotDownloadingId((curr) => (curr === rec.id ? null : curr));
    }
  };

  const handleDeleteBotRecord = async (id: string) => {
    setBotHistoryError(null);
    botAudioCacheRef.current.delete(id);
    if (activeTrack?.id === id) {
      setActiveTrack(null);
      setIsPlaying(false);
    }
    setBotHistoryData((prev) =>
      prev
        ? {
            ...prev,
            records: prev.records.filter((r) => r.id !== id),
            totalStorageBytes: prev.records
              .filter((r) => r.id !== id)
              .reduce((sum, r) => sum + r.fileSizeBytes, 0),
          }
        : prev,
    );
    try {
      await authFetch(`/api/bot/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      void fetchBotHistory(false);
    }
  };

  const handleClearAllBotRecords = async () => {
    setBotHistoryError(null);
    botAudioCacheRef.current.clear();
    setBotHistoryData((prev) =>
      prev ? { ...prev, records: [], totalStorageBytes: 0 } : prev,
    );
    try {
      await authFetch('/api/bot/history', { method: 'DELETE' });
    } catch {
      void fetchBotHistory(false);
    }
  };

  const handleResetBotUsage = async () => {
    setBotHistoryError(null);
    try {
      const resp = await authFetch('/api/bot/usage/reset', { method: 'POST' });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json.usage) {
        setBotHistoryData((prev) => (prev ? { ...prev, usage: json.usage } : prev));
      }
    } catch {
      void fetchBotHistory(false);
    }
  };

  // Fetch server-side filtered Gemini 2,000+ prebuilt voice catalog (only after authorized)
  useEffect(() => {
    if (authStatus !== 'authorized' || legalStatus?.needsAppAcceptance) {
      return;
    }

    if (voiceFilters.onlyCustom || voiceFilters.onlyFavorites) {
      setIsLoadingCatalog(false);
      return;
    }

    const cacheKey = [
      voiceFilters.gender,
      voiceFilters.languageCode,
      voiceFilters.pitch,
      voiceFilters.context,
      voiceFilters.search.trim().toLowerCase(),
    ].join('|');

    const cached = catalogCacheRef.current.get(cacheKey);
    if (cached) {
      setExtendedVoices(cached.voices);
      setNextPageToken(cached.nextPageToken);
      setCatalogSource(cached.source);
      setIsLoadingCatalog(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsLoadingCatalog(true);
      try {
        const params = new URLSearchParams();
        params.set('page_size', '20');
        if (voiceFilters.gender !== 'all') params.set('gender', voiceFilters.gender);
        if (voiceFilters.languageCode !== 'all') params.set('language_code', voiceFilters.languageCode);
        if (voiceFilters.pitch !== 'all') params.set('pitch', voiceFilters.pitch);
        if (voiceFilters.context !== 'all') params.set('context', voiceFilters.context);
        if (voiceFilters.search.trim()) params.set('search', voiceFilters.search.trim());

        const resp = await authFetch(`/api/voices/catalog?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = await resp.json().catch(() => ({}));
        const fetched: VoiceEntry[] = Array.isArray(data.voices) ? data.voices : [];
        const token: string | null =
          typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;
        const source: 'api' | 'classic' =
          data.source === 'api' && fetched.length > 0 ? 'api' : 'classic';

        for (const v of fetched) {
          knownExtendedMapRef.current.set(v.voiceRef, v);
        }

        catalogCacheRef.current.set(cacheKey, { voices: fetched, nextPageToken: token, source });
        setExtendedVoices(fetched);
        setNextPageToken(token);
        setCatalogSource(source);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setExtendedVoices([]);
        setNextPageToken(null);
        setCatalogSource('classic');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingCatalog(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    authStatus,
    legalStatus?.needsAppAcceptance,
    voiceFilters.gender,
    voiceFilters.languageCode,
    voiceFilters.pitch,
    voiceFilters.context,
    voiceFilters.search,
    voiceFilters.onlyCustom,
    voiceFilters.onlyFavorites,
  ]);

  const favoriteVoiceRefs = useMemo(
    () => new Set(favoriteVoices.map((v) => normalizeVoiceRefKey(v.voiceRef))),
    [favoriteVoices],
  );

  const handleToggleFavoriteVoice = (voice: VoiceEntry) => {
    const targetKey = normalizeVoiceRefKey(voice.voiceRef);
    const wasFavorited = favoriteVoiceRefs.has(targetKey);
    setFavoriteVoices((prev) => toggleFavoriteVoiceList(prev, voice));
    if (authUser?.uid && cloudHydratedRef.current) {
      if (wasFavorited) {
        void deleteCloudFavoriteVoice(authUser.uid, voice.voiceRef).catch(() => {});
      } else {
        void upsertCloudFavoriteVoice(authUser.uid, voice).catch(() => {});
      }
    }
  };

  const handleLoadMoreCatalog = async () => {
    if (!nextPageToken || isLoadingMoreCatalog) return;
    setIsLoadingMoreCatalog(true);
    try {
      const params = new URLSearchParams();
      params.set('page_size', '20');
      params.set('page_token', nextPageToken);
      if (voiceFilters.gender !== 'all') params.set('gender', voiceFilters.gender);
      if (voiceFilters.languageCode !== 'all') params.set('language_code', voiceFilters.languageCode);
      if (voiceFilters.pitch !== 'all') params.set('pitch', voiceFilters.pitch);
      if (voiceFilters.context !== 'all') params.set('context', voiceFilters.context);
      if (voiceFilters.search.trim()) params.set('search', voiceFilters.search.trim());

      const resp = await authFetch(`/api/voices/catalog?${params.toString()}`);
      const data = await resp.json().catch(() => ({}));
      const fetched: VoiceEntry[] = Array.isArray(data.voices) ? data.voices : [];
      const token: string | null =
        typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;

      for (const v of fetched) {
        knownExtendedMapRef.current.set(v.voiceRef, v);
      }

      const alreadyShownRefs = new Set<string>(
        [...customVoices, ...PREBUILT_GEMINI_VOICES, ...extendedVoices].map((v) =>
          normalizeVoiceRefKey(v.voiceRef),
        ),
      );
      const { merged, addedRefs } = appendNewCatalogVoices(
        extendedVoices,
        fetched,
        alreadyShownRefs,
      );

      const cacheKey = [
        voiceFilters.gender,
        voiceFilters.languageCode,
        voiceFilters.pitch,
        voiceFilters.context,
        voiceFilters.search.trim().toLowerCase(),
      ].join('|');
      catalogCacheRef.current.set(cacheKey, {
        voices: merged,
        nextPageToken: token,
        source: merged.length > 0 ? 'api' : 'classic',
      });
      setExtendedVoices(merged);
      setNewlyLoadedVoiceRefs(new Set(addedRefs));
      setNextPageToken(token);
    } catch {
      // keep existing voices on transient load-more failure
    } finally {
      setIsLoadingMoreCatalog(false);
    }
  };

  const handleChangeVoiceFilters = (patch: Partial<VoiceFilterState>) => {
    setNewlyLoadedVoiceRefs(new Set());
    setVoiceFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleResetVoiceFilters = () => {
    setNewlyLoadedVoiceRefs(new Set());
    setVoiceFilters(DEFAULT_VOICE_FILTERS);
  };

  const allVoices = useMemo(() => {
    const merged = mergeVoiceLists(
      customVoices,
      PREBUILT_GEMINI_VOICES,
      extendedVoices,
      favoriteVoices,
    );
    const extras: VoiceEntry[] = [];
    for (const ref of [studioState.voiceRef, studioState.secondaryVoiceRef]) {
      if (ref && !merged.some((v) => v.voiceRef === ref)) {
        const remembered = knownExtendedMapRef.current.get(ref);
        if (remembered) extras.push(remembered);
      }
    }
    return extras.length > 0 ? [...merged, ...extras] : merged;
  }, [
    customVoices,
    extendedVoices,
    favoriteVoices,
    studioState.voiceRef,
    studioState.secondaryVoiceRef,
  ]);

  const filteredVoices = useMemo(() => {
    const sourceList = voiceFilters.onlyFavorites
      ? mergeVoiceLists(favoriteVoices, customVoices, PREBUILT_GEMINI_VOICES, extendedVoices)
      : mergeVoiceLists(customVoices, PREBUILT_GEMINI_VOICES, extendedVoices);
    return filterVoices(sourceList, voiceFilters, favoriteVoiceRefs);
  }, [customVoices, extendedVoices, favoriteVoices, favoriteVoiceRefs, voiceFilters]);

  const setTheme = (theme: StudioTheme) => {
    setPrefs((prev) => ({ ...prev, theme }));
  };

  const setLocale = (locale: AppLocale) => {
    setPrefs((prev) => ({ ...prev, locale }));
  };

  const handleAudioGenerated = async (record: HistoryRecord) => {
    setHistory((prev) => [record, ...prev]);
    setActiveTrack(record);
    setAutoPlaySignal((n) => n + 1);
    setPrefs((prev) => ({
      ...prev,
      defaultModel: record.model,
      defaultLanguage: record.language,
      defaultVoiceRef: record.voiceRef,
    }));
    try {
      // Cloud copy (if any) was already written by the server during /api/tts/speak
      await saveHistoryRecord(record);
    } catch {
      // Non-fatal if browser blocks IndexedDB in private mode
    }
  };

  const handleDeleteRecord = async (id: string) => {
    const target = history.find((r) => r.id === id);
    setHistory((prev) => prev.filter((r) => r.id !== id));
    if (activeTrack?.id === id) {
      setActiveTrack(null);
      setIsPlaying(false);
    }
    try {
      await deleteHistoryRecord(id);
    } catch {
      // ignore
    }
    if (authUser?.uid) {
      void deleteCloudRecording(authUser.uid, id, target?.storagePath).catch(() => {});
    }
  };

  const handleClearAll = async () => {
    const toDelete = [...history];
    setHistory([]);
    setActiveTrack(null);
    setIsPlaying(false);
    try {
      await clearAllHistory();
    } catch {
      // ignore
    }
    if (authUser?.uid) {
      for (const rec of toDelete) {
        void deleteCloudRecording(authUser.uid, rec.id, rec.storagePath).catch(() => {});
      }
    }
  };

  const handleDownloadLatest = () => {
    const latest = history[0] ?? activeTrack;
    if (!latest) return;
    void downloadRecordMp3(latest);
  };

  const handleLoadIntoStudio = (record: HistoryRecord) => {
    setStudioState((prev) => ({
      ...prev,
      mode: record.mode,
      model: record.model,
      language: record.language,
      voiceRef: record.voiceRef,
      secondaryVoiceRef: record.secondaryVoiceRef || prev.secondaryVoiceRef,
      ultraHuman: record.ultraHuman,
      segments:
        record.segments && record.segments.length > 0
          ? record.segments
          : [
              {
                id: `seg-${Date.now()}`,
                speaker: 'A',
                text: record.textPreview,
                emotion: 'natural',
                customStyle: '',
                speed: 1.0,
                pauseAfterMs: 0,
              },
            ],
    }));
    setActiveTab('studio');
  };

  const stopOtherAudio = () => {
    previewAudioRef.current?.pause();
    setIsPlaying(false);
  };

  const playPreviewBlob = (blob: Blob) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    setIsPlaying(false); // never play a voice sample over the finished recording
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    previewAudioRef.current = audio;
    audio.onended = () => URL.revokeObjectURL(url);
    audio.play().catch(() => {});
  };

  // Credits (spec §5.2): wallet + prices for labels; refreshed after paid calls and on 402
  const reloadCredits = useCallback(async () => {
    try {
      setCredits(await fetchCredits());
    } catch (err) {
      console.error('[credits]', err instanceof Error ? err.message : err);
    }
  }, []);

  useEffect(() => {
    if (authStatus !== 'authorized' || legalStatus?.needsAppAcceptance) return;
    void reloadCredits();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reloadCredits(), 400);
    };
    const onInsufficient = (e: Event) => {
      const d = (e as CustomEvent<{ required: number; balance: number }>).detail;
      setCreditAlert({ required: d.required, balance: d.balance });
      onChanged();
    };
    window.addEventListener(CREDITS_CHANGED_EVENT, onChanged);
    window.addEventListener(INSUFFICIENT_CREDITS_EVENT, onInsufficient);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(CREDITS_CHANGED_EVENT, onChanged);
      window.removeEventListener(INSUFFICIENT_CREDITS_EVENT, onInsufficient);
    };
  }, [authStatus, legalStatus?.needsAppAcceptance, reloadCredits]);

  const handlePreviewVoice = async (voice: VoiceEntry) => {
    setPreviewError(null);
    const langCode = studioState.language || 'th';
    const langObj =
      SUPPORTED_LANGUAGES.find((l) => l.code === langCode) ?? SUPPORTED_LANGUAGES[0];
    const cacheKey = getVoicePreviewCacheKey(voice.voiceRef, langObj.code, voice.gender);

    const cached = await getCachedPreview(cacheKey);
    if (cached) {
      handleRecordUsageCost(
        estimateUsageCost({
          model: 'gemini-3.8-flash-lite-tts',
          action: 'preview',
          cached: true,
        }),
      );
      playPreviewBlob(cached);
      return;
    }

    setPreviewingVoiceRef(voice.voiceRef);
    try {
      // Free server-cached preview (spec §5.4.3) — no credits, shared by everyone
      const qs = new URLSearchParams({ voiceRef: voice.voiceRef, language: langObj.code, gender: voice.gender });
      // Lets the server find an extended-catalog voice in Google's list (verified server-side)
      if (voice.fromExtendedCatalog && voice.languageCode) qs.set('voiceLanguage', voice.languageCode);
      const resp = await authFetch(`/api/voices/preview?${qs.toString()}`);
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        setPreviewError(data.error || 'Voice preview failed.');
        return;
      }
      const blob = await resp.blob();
      await setCachedPreview(cacheKey, blob);
      playPreviewBlob(blob);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Preview request failed.');
    } finally {
      setPreviewingVoiceRef(null);
    }
  };

  const themeOptions: Array<{ id: StudioTheme; label: string; icon: typeof Moon }> = [
    { id: 'dark', label: t(prefs.locale, 'themeDark'), icon: Moon },
    { id: 'light', label: t(prefs.locale, 'themeLight'), icon: Sun },
    { id: 'analog', label: t(prefs.locale, 'themeAnalog'), icon: Radio },
  ];

  const displayControls = (
    <div className="flex flex-wrap items-center gap-2">
      {/* 3-Theme Segmented Switcher */}
      <div
        role="group"
        aria-label="Visual theme"
        className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
      >
        {themeOptions.map((opt) => {
          const Icon = opt.icon;
          const active = prefs.theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              aria-pressed={active}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{opt.label}</span>
            </button>
          );
        })}
      </div>

      {/* Bilingual TH / EN Switcher */}
      <div
        role="group"
        aria-label="Interface language"
        className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
      >
        <Globe className="mx-1.5 h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
        {(['th', 'en'] as const).map((loc) => (
          <button
            key={loc}
            type="button"
            onClick={() => setLocale(loc)}
            aria-pressed={prefs.locale === loc}
            className={`rounded px-2 py-1 text-xs font-semibold uppercase transition-colors ${
              prefs.locale === loc
                ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {loc}
          </button>
        ))}
      </div>
    </div>
  );

  if (authStatus !== 'authorized') {
    return (
      <>
        <AuthGate
          locale={prefs.locale}
          status={authStatus}
          signedInEmail={authUser?.email}
          authError={authError}
          isSigningIn={isSigningIn}
          onSignIn={handleGoogleSignIn}
          onPasswordSignIn={(username, password) => void handlePasswordSignIn(username, password)}
          onSignOut={handleSignOut}
          onSetLocale={setLocale}
          onOpenLegal={setOpenLegalDoc}
        />
        {openLegalDoc && (
          <LegalDocumentModal
            docId={openLegalDoc}
            onSwitchDoc={setOpenLegalDoc}
            onClose={() => setOpenLegalDoc(null)}
          />
        )}
      </>
    );
  }

  if (legalStatus?.needsAppAcceptance) {
    return (
      <>
        <LegalAcceptanceModal
          legalStatus={legalStatus}
          userEmail={accountDisplayName(authUser?.email)}
          onAccepted={(updated) => setLegalStatus(updated)}
          onOpenDoc={setOpenLegalDoc}
          onSignOut={handleSignOut}
        />
        {openLegalDoc && (
          <LegalDocumentModal
            docId={openLegalDoc}
            onSwitchDoc={setOpenLegalDoc}
            onClose={() => setOpenLegalDoc(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-[var(--dock-h)] lg:pb-24">
      <TopBar
        locale={prefs.locale}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        displayControls={displayControls}
        historyCount={history.length}
        customVoiceCount={customVoices.length}
        botHistoryCount={botHistoryData?.records.length ?? 0}
        hasLatestAudio={history.length > 0 || activeTrack !== null}
        onDownloadLatest={handleDownloadLatest}
        userEmail={accountDisplayName(authUser?.email)}
        onSignOut={handleSignOut}
        onOpenSettings={() => setSettingsOpen(true)}
        role={role}
        creditBalance={credits && !credits.free ? credits.balance : null}
      />

      <main className="mx-auto max-w-[1440px] px-3 pt-3 sm:px-6 lg:pt-5">
        {/* Workspace Utility Strip: All 3 Themes + Bilingual TH/EN Switcher */}
        <div className="mb-5 hidden flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4 lg:flex">
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
            <span className="font-medium text-[var(--text-secondary)]">
              {activeTab === 'studio'
                ? t(prefs.locale, 'navStudio')
                : activeTab === 'voices'
                  ? t(prefs.locale, 'navVoices')
                  : activeTab === 'bot'
                    ? t(prefs.locale, 'navBot')
                    : activeTab === 'credits'
                      ? t(prefs.locale, 'navCredits')
                      : activeTab === 'admin'
                        ? t(prefs.locale, 'navAdmin')
                        : t(prefs.locale, 'navHistory')}
            </span>
            <span aria-hidden="true">/</span>
            <span className="font-mono-num">{studioState.model}</span>
            <span aria-hidden="true">·</span>
            <span>
              {allVoices.find((v) => v.voiceRef === studioState.voiceRef)?.name ??
                studioState.voiceRef}
            </span>
          </div>

          {displayControls}
        </div>

        {previewError && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs text-[var(--status-danger)]"
          >
            <span>{previewError}</span>
            <button
              type="button"
              onClick={() => setPreviewError(null)}
              className="ml-4 font-semibold"
            >
              ×
            </button>
          </div>
        )}

        {creditAlert && (
          <InsufficientCreditsModal
            required={creditAlert.required}
            balance={creditAlert.balance}
            onClose={() => setCreditAlert(null)}
            onTopUp={() => {
              setCreditAlert(null);
              setActiveTab('credits');
              window.scrollTo({ top: 0 });
            }}
          />
        )}

        {/* Active View */}
        {activeTab === 'studio' && (
          <StudioView
            locale={prefs.locale}
            state={studioState}
            onChangeState={setStudioState}
            allVoices={allVoices}
            filteredVoices={filteredVoices}
            voiceFilters={voiceFilters}
            onChangeVoiceFilters={handleChangeVoiceFilters}
            onResetVoiceFilters={handleResetVoiceFilters}
            isLoadingCatalog={isLoadingCatalog}
            isLoadingMoreCatalog={isLoadingMoreCatalog}
            nextPageToken={nextPageToken}
            onLoadMoreCatalog={handleLoadMoreCatalog}
            catalogSource={catalogSource}
            favoriteVoices={favoriteVoices}
            favoriteVoiceRefs={favoriteVoiceRefs}
            customVoiceCount={customVoices.length}
            newlyLoadedVoiceRefs={newlyLoadedVoiceRefs}
            onToggleFavoriteVoice={handleToggleFavoriteVoice}
            costLedger={costLedger}
            onRecordUsageCost={handleRecordUsageCost}
            onResetCostLedger={handleResetCostLedger}
            previewingVoiceRef={previewingVoiceRef}
            onPreviewVoice={handlePreviewVoice}
            isPlayerPlaying={isPlaying}
            onStopOtherAudio={stopOtherAudio}
            onAudioGenerated={handleAudioGenerated}
            onOpenVoiceLab={() => setActiveTab('voices')}
            pricing={credits && !credits.free ? credits.pricing : null}
            charsPerSec={charsPerSec}
          />
        )}

        {activeTab === 'voices' && (
          <VoiceLabView
            locale={prefs.locale}
            pricing={credits && !credits.free ? credits.pricing : null}
            legalStatus={legalStatus}
            onLegalStatusChange={setLegalStatus}
            onOpenLegal={setOpenLegalDoc}
            allVoices={allVoices}
            filteredVoices={filteredVoices}
            voiceFilters={voiceFilters}
            onChangeVoiceFilters={handleChangeVoiceFilters}
            onResetVoiceFilters={handleResetVoiceFilters}
            isLoadingCatalog={isLoadingCatalog}
            isLoadingMoreCatalog={isLoadingMoreCatalog}
            nextPageToken={nextPageToken}
            onLoadMoreCatalog={handleLoadMoreCatalog}
            catalogSource={catalogSource}
            favoriteCount={favoriteVoices.length}
            favoriteVoiceRefs={favoriteVoiceRefs}
            newlyLoadedVoiceRefs={newlyLoadedVoiceRefs}
            onToggleFavoriteVoice={handleToggleFavoriteVoice}
            selectedVoiceRef={studioState.voiceRef}
            previewingVoiceRef={previewingVoiceRef}
            onSelectVoice={(voiceRef) =>
              setStudioState((prev) => ({ ...prev, voiceRef }))
            }
            onPreviewVoice={handlePreviewVoice}
            onAddCustomVoice={(voice) => {
              setCustomVoices((prev) => [
                voice,
                ...prev.filter((v) => v.voiceRef !== voice.voiceRef),
              ]);
              if (authUser?.uid && cloudHydratedRef.current) {
                void upsertCloudCustomVoice(authUser.uid, voice).catch(() => {});
              }
            }}
            onDeleteCustomVoice={(id) => {
              const target = customVoices.find((v) => v.id === id);
              setCustomVoices((prev) => prev.filter((v) => v.id !== id));
              // spec §5.6: deleting removes the voice at Gemini too (server keeps the consent evidence)
              if (target?.voiceRef && /^voice(key)?_/.test(target.voiceRef)) {
                void authFetch(`/api/voices/${encodeURIComponent(target.voiceRef)}`, { method: 'DELETE' }).catch(() => {});
              }
              if (authUser?.uid && cloudHydratedRef.current) {
                void deleteCloudCustomVoice(authUser.uid, id).catch(() => {});
              }
            }}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            locale={prefs.locale}
            records={history}
            activeTrackId={activeTrack?.id ?? null}
            isPlaying={isPlaying}
            onPlayTrack={(rec) => {
              setActiveTrack(rec);
              setAutoPlaySignal((n) => n + 1);
            }}
            onTogglePause={() => setIsPlaying((p) => !p)}
            onDeleteRecord={handleDeleteRecord}
            onClearAll={handleClearAll}
            onLoadIntoStudio={handleLoadIntoStudio}
            onGoToStudio={() => setActiveTab('studio')}
          />
        )}

        {activeTab === 'keys' && <ApiKeysView role={role} />}

        {activeTab === 'credits' && <CreditsView credits={credits} onReload={reloadCredits} />}

        {activeTab === 'admin' && role === 'owner' && <AdminView pricing={credits?.pricing ?? null} canManageLogins={!isLoginEmail(authUser?.email)} />}

        {activeTab === 'bot' && (
          <BotHistoryView
            locale={prefs.locale}
            data={botHistoryData}
            isLoading={botHistoryLoading}
            error={botHistoryError}
            activeTrackId={activeTrack?.id ?? null}
            isPlaying={isPlaying}
            loadingAudioId={botAudioLoadingId}
            downloadingId={botDownloadingId}
            onRefresh={(forceCleanup) => void fetchBotHistory(forceCleanup)}
            onPlayRecord={(rec) => void handlePlayBotRecord(rec)}
            onTogglePause={() => setIsPlaying((p) => !p)}
            onDownloadRecord={(rec) => void handleDownloadBotRecord(rec)}
            onDeleteRecord={(id) => void handleDeleteBotRecord(id)}
            onClearAllRecords={() => void handleClearAllBotRecords()}
            onResetUsage={() => void handleResetBotUsage()}
          />
        )}

        {/* App Footer: Terms, Privacy & Settings */}
        <footer className={`mt-10 ${isCompact && activeTab === 'studio' ? 'hidden' : 'flex'} flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-5 pb-4 text-xs text-[var(--text-muted)]`}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              onClick={() => setOpenLegalDoc('terms')}
              className="underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
            >
              เงื่อนไขการใช้งาน
            </button>
            <button
              type="button"
              onClick={() => setOpenLegalDoc('privacy')}
              className="underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
            >
              นโยบายความเป็นส่วนตัว
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
            >
              ตั้งค่าบัญชี / ลบบัญชี
            </button>
          </div>
          <span className="font-mono-num text-[11px]">
            เอกสารกฎหมายฉบับร่าง ({LEGAL_TERMS_VERSION})
          </span>
        </footer>
      </main>

      {settingsOpen && (
        <SettingsModal
          userEmail={accountDisplayName(authUser?.email)}
          role={role}
          creditBalance={credits && !credits.free ? credits.balance : null}
          legalStatus={legalStatus}
          onOpenDoc={setOpenLegalDoc}
          onAccountDeleted={handleAccountDeleted}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {openLegalDoc && (
        <LegalDocumentModal
          docId={openLegalDoc}
          onSwitchDoc={setOpenLegalDoc}
          onClose={() => setOpenLegalDoc(null)}
        />
      )}

      <StudioPlayerBar
        locale={prefs.locale}
        track={activeTrack}
        autoPlaySignal={autoPlaySignal}
        isPlayingExternal={isPlaying}
        onPlayingChange={setIsPlaying}
        compact={isCompact}
        inStudio={activeTab === 'studio'}
        historyCount={history.length}
        onOpenHistory={() => handleTabChange('history')}
      />

      <SaveFilePrompt locale={prefs.locale} />
      <OfflineIndicator locale={prefs.locale} />
    </div>
  );
}
