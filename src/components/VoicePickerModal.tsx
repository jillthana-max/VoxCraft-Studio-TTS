import { Fragment, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Heart,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { VOICE_CONTEXT_OPTIONS, VOICE_PITCH_OPTIONS } from '../shared/catalog';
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
import { t } from '../utils/i18n';

interface VoicePickerModalProps {
  open: boolean;
  locale: AppLocale;
  title: string;
  selectedVoiceRef: string;
  filteredVoices: VoiceEntry[];
  voiceFilters: VoiceFilterState;
  onChangeVoiceFilters: (patch: Partial<VoiceFilterState>) => void;
  onResetVoiceFilters: () => void;
  favoriteCount: number;
  customCount: number;
  favoriteVoiceRefs: Set<string>;
  newlyLoadedVoiceRefs: Set<string>;
  previewingVoiceRef: string | null;
  isLoadingCatalog: boolean;
  isLoadingMoreCatalog: boolean;
  nextPageToken: string | null;
  onLoadMoreCatalog: () => void;
  onSelectVoice: (voiceRef: string) => void;
  onPreviewVoice: (voice: VoiceEntry) => void;
  onToggleFavoriteVoice: (voice: VoiceEntry) => void;
  onOpenVoiceLab: () => void;
  onClose: () => void;
}

export function VoicePickerModal({
  open,
  locale,
  title,
  selectedVoiceRef,
  filteredVoices,
  voiceFilters,
  onChangeVoiceFilters,
  onResetVoiceFilters,
  favoriteCount,
  customCount,
  favoriteVoiceRefs,
  newlyLoadedVoiceRefs,
  previewingVoiceRef,
  isLoadingCatalog,
  isLoadingMoreCatalog,
  nextPageToken,
  onLoadMoreCatalog,
  onSelectVoice,
  onPreviewVoice,
  onToggleFavoriteVoice,
  onOpenVoiceLab,
  onClose,
}: VoicePickerModalProps) {
  const newDividerRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [scopeTab, setScopeTab] = useState<'all' | 'favorites' | 'custom'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyId = (voiceRef: string) => {
    navigator.clipboard?.writeText(voiceRef).catch(() => {});
    setCopiedId(voiceRef);
    setTimeout(() => setCopiedId((prev) => (prev === voiceRef ? null : prev)), 1500);
  };

  useEffect(() => {
    if (!open) return;
    if (voiceFilters.onlyFavorites) setScopeTab('favorites');
    else if (voiceFilters.onlyCustom) setScopeTab('custom');
    else setScopeTab('all');
  }, [open, voiceFilters.onlyFavorites, voiceFilters.onlyCustom]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open && newlyLoadedVoiceRefs.size > 0 && newDividerRef.current) {
      newDividerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [open, newlyLoadedVoiceRefs]);

  if (!open) return null;

  const handleScopeChange = (next: 'all' | 'favorites' | 'custom') => {
    setScopeTab(next);
    onChangeVoiceFilters({
      onlyFavorites: next === 'favorites',
      onlyCustom: next === 'custom',
    });
  };

  const activeFilterCount = countActiveVoiceFilters(voiceFilters);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {t(locale, 'voicePickerHint')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, 'voicePickerClose')}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scope Tabs + Search + Compact 3-Filter Strip (Gender, Pitch, Use-Case) */}
        <div className="space-y-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Voice picker collections"
              className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={scopeTab === 'all'}
                onClick={() => handleScopeChange('all')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  scopeTab === 'all'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t(locale, 'filterAll')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scopeTab === 'favorites'}
                onClick={() => handleScopeChange('favorites')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  scopeTab === 'favorites'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Heart
                  className={`h-3 w-3 ${
                    scopeTab === 'favorites'
                      ? 'fill-current'
                      : favoriteCount > 0
                        ? 'fill-[var(--status-danger)] text-[var(--status-danger)]'
                        : ''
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
                role="tab"
                aria-selected={scopeTab === 'custom'}
                onClick={() => handleScopeChange('custom')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  scopeTab === 'custom'
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t(locale, 'filterCustom')}
                {customCount > 0 ? ` (${customCount})` : ''}
              </button>
            </div>

            <div className="relative min-w-[180px] flex-1 sm:max-w-[240px]">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                value={voiceFilters.search}
                onChange={(e) => onChangeVoiceFilters({ search: e.target.value })}
                placeholder={t(locale, 'searchVoicesPlaceholder')}
                aria-label={t(locale, 'searchVoicesPlaceholder')}
                className="h-8 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-2.5 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <select
              aria-label={t(locale, 'filterGender')}
              value={voiceFilters.gender}
              onChange={(e) =>
                onChangeVoiceFilters({
                  gender: e.target.value as VoiceFilterState['gender'],
                })
              }
              className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="all">
                {t(locale, 'filterGender')}: {t(locale, 'filterAll')}
              </option>
              <option value="female">{t(locale, 'filterFemale')}</option>
              <option value="male">{t(locale, 'filterMale')}</option>
            </select>

            <select
              aria-label={t(locale, 'filterPitch')}
              value={voiceFilters.pitch}
              onChange={(e) =>
                onChangeVoiceFilters({
                  pitch: e.target.value as 'all' | VoicePitch,
                })
              }
              className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
            >
              {VOICE_PITCH_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {locale === 'th' ? opt.labelTh : opt.labelEn}
                </option>
              ))}
            </select>

            <select
              aria-label={t(locale, 'filterContext')}
              value={voiceFilters.context}
              onChange={(e) =>
                onChangeVoiceFilters({
                  context: e.target.value as 'all' | VoiceContext,
                })
              }
              className="h-8 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
            >
              {VOICE_CONTEXT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {locale === 'th' ? opt.labelTh : opt.labelEn}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Compact Scrollable Voice Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {filteredVoices.length === 0 && !isLoadingCatalog ? (
            <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
              <p className="text-xs text-[var(--text-secondary)]">
                {scopeTab === 'favorites' && favoriteCount === 0
                  ? t(locale, 'emptyFavoritesNote')
                  : locale === 'th'
                    ? 'ไม่พบเสียงที่ตรงกับเงื่อนไขตัวกรองที่เลือก'
                    : 'No voices match the current filter.'}
              </p>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={onResetVoiceFilters}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-strong)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t(locale, 'resetFilters')}</span>
                </button>
              )}
            </div>
          ) : (
            filteredVoices.map((voice, idx) => {
              const isSelected = selectedVoiceRef === voice.voiceRef;
              const isPreviewing = previewingVoiceRef === voice.voiceRef;
              const isFav = isVoiceFavorited(favoriteVoiceRefs, voice.voiceRef);
              const isCustom = voice.kind !== 'prebuilt';
              const isNewlyLoaded = newlyLoadedVoiceRefs.has(
                normalizeVoiceRefKey(voice.voiceRef),
              );
              const traitLabel = locale === 'th' ? voice.traitTh : voice.traitEn;
              const genderLabel =
                voice.gender === 'female'
                  ? t(locale, 'filterFemale')
                  : voice.gender === 'male'
                    ? t(locale, 'filterMale')
                    : null;

              return (
                <Fragment key={voice.id}>
                  {idx === firstNewIdx && newlyLoadedVisibleCount > 0 && (
                    <div
                      ref={newDividerRef}
                      className="flex items-center gap-2.5 bg-[var(--bg-surface-alt)] px-4 py-1.5"
                    >
                      <div className="h-px flex-1 bg-[var(--accent)] opacity-45" />
                      <span className="text-[11px] font-semibold text-[var(--accent)] whitespace-nowrap">
                        {t(locale, 'newlyLoadedDivider')} (+{newlyLoadedVisibleCount})
                      </span>
                      <div className="h-px flex-1 bg-[var(--accent)] opacity-45" />
                    </div>
                  )}

                  <div
                    className={`flex items-center gap-2.5 px-3.5 py-2 transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-soft)]'
                        : 'hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    {/* Play Sample Button */}
                    <button
                      type="button"
                      onClick={() => onPreviewVoice(voice)}
                      disabled={isPreviewing}
                      aria-label={`Preview ${voice.name}`}
                      title={t(locale, 'previewVoiceBtn')}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] text-[var(--accent)] sm:h-8 sm:w-8 transition-colors hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      {isPreviewing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {/* Compact Name + Trait Row (Click to Select) */}
                    <button
                      type="button"
                      onClick={() => {
                        onSelectVoice(voice.voiceRef);
                        onClose();
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {voice.name}
                          </span>
                          {traitLabel && (
                            <span className="truncate text-xs text-[var(--text-secondary)]">
                              · {traitLabel}
                            </span>
                          )}
                          {isNewlyLoaded && (
                            <span className="shrink-0 text-[11px] font-semibold text-[var(--accent)]">
                              · {t(locale, 'newlyLoadedLabel')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] whitespace-nowrap text-[var(--text-muted)]">
                          <span>
                            {isCustom
                              ? t(locale, 'myVoicesBadge')
                              : voice.fromExtendedCatalog
                                ? 'Gemini 2K+'
                                : t(locale, 'prebuiltBadge')}
                          </span>
                          {genderLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{genderLabel}</span>
                            </>
                          )}
                          {voice.pitch && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {voice.pitch === 'low'
                                  ? t(locale, 'pitchLow')
                                  : voice.pitch === 'high'
                                    ? t(locale, 'pitchHigh')
                                    : t(locale, 'pitchMedium')}
                              </span>
                            </>
                          )}
                          {/* Voice IDs are for API/MCP use: on phones they live in the Voice Lab only */}
                          <span aria-hidden="true" className="hidden sm:inline">·</span>
                          <span className="font-mono-num hidden max-w-[140px] truncate sm:inline" title={voice.voiceRef}>
                            {voice.voiceRef}
                          </span>
                        </div>
                      </div>

                      {isSelected && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[var(--accent)] whitespace-nowrap">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t(locale, 'selectedVoice')}</span>
                        </span>
                      )}
                    </button>

                    {/* Copy voice ID (for MCP / API use) */}
                    <button
                      type="button"
                      onClick={() => handleCopyId(voice.voiceRef)}
                      aria-label={`${t(locale, 'copyId')} ${voice.name}`}
                      title={`${t(locale, 'copyId')}: ${voice.voiceRef}`}
                      className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] sm:inline-flex"
                    >
                      {copiedId === voice.voiceRef ? (
                        <Check className="h-3.5 w-3.5 text-[var(--status-success)]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {/* Heart Favorite Toggle */}
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteVoice(voice)}
                      aria-pressed={isFav}
                      aria-label={`${isFav ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')} ${voice.name}`}
                      title={isFav ? t(locale, 'favoriteRemove') : t(locale, 'favoriteAdd')}
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border transition-colors sm:h-8 sm:w-8 ${
                        isFav
                          ? 'border-[var(--status-danger)]/50 bg-[var(--bg-surface-alt)] text-[var(--status-danger)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-muted)] hover:border-[var(--status-danger)]/50 hover:text-[var(--status-danger)]'
                      }`}
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </Fragment>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-muted)]">
            <span className="font-mono-num font-semibold text-[var(--text-secondary)]">
              {filteredVoices.length}
            </span>
            <span>{t(locale, 'voicesFound')}</span>
            {isLoadingCatalog && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" aria-hidden="true" />
            )}
          </div>

          <div className="flex items-center gap-2">
            {nextPageToken && scopeTab === 'all' && (
              <button
                type="button"
                onClick={onLoadMoreCatalog}
                disabled={isLoadingMoreCatalog}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap"
              >
                {isLoadingMoreCatalog && (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                )}
                <span>
                  {isLoadingMoreCatalog ? t(locale, 'loadingVoices') : `+ ${t(locale, 'loadMoreVoices')}`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenVoiceLab();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] whitespace-nowrap"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>{locale === 'th' ? 'คลังเสียง & โคลนเสียง' : 'Full Voice Lab'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
