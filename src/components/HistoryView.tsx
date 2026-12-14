import { useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  CheckSquare,
  Cloud,
  Captions,
  Download,
  Loader2,
  Pause,
  Play,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import type { AppLocale, HistoryRecord, ScriptMode } from '../shared/types';
import {
  downloadHistoryAsZip,
  downloadRecordMp3,
  downloadRecordSrt,
  downloadRecordWav,
  formatBytes,
  formatDuration,
  formatTimestamp,
} from '../utils/audioClient';
import { formatThb, formatUsd } from '../shared/costUtils';
import { t } from '../utils/i18n';

interface HistoryViewProps {
  locale: AppLocale;
  records: HistoryRecord[];
  activeTrackId: string | null;
  isPlaying: boolean;
  onPlayTrack: (record: HistoryRecord) => void;
  onTogglePause: () => void;
  onDeleteRecord: (id: string) => void;
  onClearAll: () => void;
  onLoadIntoStudio: (record: HistoryRecord) => void;
  onGoToStudio: () => void;
}

export function HistoryView({
  locale,
  records,
  activeTrackId,
  isPlaying,
  onPlayTrack,
  onTogglePause,
  onDeleteRecord,
  onClearAll,
  onLoadIntoStudio,
  onGoToStudio,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | ScriptMode>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zipFormat, setZipFormat] = useState<'mp3' | 'wav'>('mp3');
  const [isZipping, setIsZipping] = useState(false);
  const [encodingMp3Id, setEncodingMp3Id] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((rec) => {
      if (modeFilter !== 'all' && rec.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        rec.title.toLowerCase().includes(q) ||
        rec.textPreview.toLowerCase().includes(q) ||
        rec.voiceName.toLowerCase().includes(q) ||
        rec.model.toLowerCase().includes(q)
      );
    });
  }, [records, query, modeFilter]);

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((r) => r.id)));
    }
  };

  const handleBulkZip = async () => {
    const chosen = records.filter((r) => selectedIds.has(r.id));
    if (chosen.length === 0) return;
    setIsZipping(true);
    try {
      await downloadHistoryAsZip(chosen, zipFormat);
    } finally {
      setIsZipping(false);
    }
  };

  const handleDownloadSingleMp3 = async (rec: HistoryRecord) => {
    setEncodingMp3Id(rec.id);
    try {
      await downloadRecordMp3(rec);
    } finally {
      setEncodingMp3Id((curr) => (curr === rec.id ? null : curr));
    }
  };

  const modeLabel = (mode: ScriptMode) => {
    if (mode === 'dual') return t(locale, 'modeDual');
    if (mode === 'segments') return t(locale, 'modeSegments');
    return t(locale, 'modeSingle');
  };

  return (
    <section aria-labelledby="history-heading" className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            id="history-heading"
            className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]"
          >
            {t(locale, 'historyTitle')}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t(locale, 'historySubtitle')}
          </p>
        </div>

        {records.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="ZIP export format"
              className="inline-flex h-10 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5"
            >
              {(['mp3', 'wav'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setZipFormat(fmt)}
                  aria-pressed={zipFormat === fmt}
                  className={`h-full rounded px-2.5 text-xs font-semibold uppercase transition-colors ${
                    zipFormat === fmt
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleBulkZip}
              disabled={selectedIds.size === 0 || isZipping}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Archive className="h-4 w-4" aria-hidden="true" />
              <span>
                {isZipping
                  ? t(locale, 'zipping')
                  : `${t(locale, 'downloadSelectedZip')} ${zipFormat.toUpperCase()}${selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}`}
              </span>
            </button>

            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--status-danger)] hover:text-[var(--status-danger)] whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t(locale, 'clearHistoryBtn')}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setSelectedIds(new Set());
                    setConfirmClear(false);
                  }}
                  className="inline-flex h-10 items-center rounded-md bg-[var(--status-danger)] px-3 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {locale === 'th' ? 'ยืนยันลบทั้งหมด' : 'Confirm Clear'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="inline-flex h-10 items-center rounded-md border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap"
                >
                  {locale === 'th' ? 'ยกเลิก' : 'Cancel'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {records.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-16 text-center">
          <p className="font-display text-lg font-semibold text-[var(--text-primary)]">
            {t(locale, 'emptyHistoryTitle')}
          </p>
          <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
            {t(locale, 'emptyHistoryDesc')}
          </p>
          <button
            type="button"
            onClick={onGoToStudio}
            className="mt-6 inline-flex h-10 items-center gap-2 rounded-md bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <span>{t(locale, 'goToStudio')}</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          {/* Filter & Select Toolbar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(locale, 'searchHistoryPlaceholder')}
                aria-label={t(locale, 'searchHistoryPlaceholder')}
                className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Filter history by mode"
                className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5"
              >
                {(['all', 'single', 'segments', 'dual'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModeFilter(m)}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      modeFilter === m
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m === 'all' ? t(locale, 'filterAll') : modeLabel(m)}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={toggleSelectAll}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                {allFilteredSelected ? (
                  <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                ) : (
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {allFilteredSelected ? t(locale, 'deselectAll') : t(locale, 'selectAll')}
                </span>
              </button>
            </div>
          </div>

          {/* High-Density History List */}
          <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {filtered.map((rec) => {
              const isCurrent = activeTrackId === rec.id;
              const isSelected = selectedIds.has(rec.id);

              return (
                <div
                  key={rec.id}
                  className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface-alt)] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSelect(rec.id)}
                      aria-label={`Select '${rec.title}' for ZIP export`}
                      aria-pressed={isSelected}
                      className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)]"
                    >
                      {isSelected ? (
                        <CheckSquare className="h-4 w-4 text-[var(--accent)]" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => (isCurrent ? onTogglePause() : onPlayTrack(rec))}
                      aria-label={isCurrent && isPlaying ? `Pause '${rec.title}'` : `Play '${rec.title}'`}
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        isCurrent
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                      }`}
                    >
                      {isCurrent && isPlaying ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-0.5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {rec.title}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[var(--text-secondary)]">
                        {rec.textPreview}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                        <span>{rec.voiceName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{rec.model.replace('gemini-', '')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{modeLabel(rec.mode)}</span>
                        {rec.ultraHuman && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[var(--accent)]">
                              {locale === 'th' ? 'เหมือนคนจริง' : 'Ultra-Human'}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{formatDuration(rec.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{formatBytes(rec.fileSizeBytes)}</span>
                        {rec.usage && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className="font-mono-num text-[var(--text-secondary)]"
                              title={t(locale, 'costHeading')}
                            >
                              {formatUsd(rec.usage.estimatedCostUsd)} ({formatThb(rec.usage.estimatedCostThb)})
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {formatTimestamp(rec.createdAt, locale)}
                        </span>
                        {rec.syncedToCloud && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <Cloud className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                              <span>{t(locale, 'cloudSyncedLabel')}</span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 pl-8 sm:pl-0">
                    <button
                      type="button"
                      onClick={() => onLoadIntoStudio(rec)}
                      aria-label={`${t(locale, 'loadIntoStudio')}: ${rec.title}`}
                      className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{locale === 'th' ? 'แก้ไข' : 'Edit'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={encodingMp3Id === rec.id || (!rec.audioBlob && !rec.audioUrl)}
                      onClick={() => handleDownloadSingleMp3(rec)}
                      aria-label={`${t(locale, 'downloadMp3')}: ${rec.title}`}
                      className="inline-flex h-8 items-center gap-1 rounded border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:opacity-50 whitespace-nowrap"
                    >
                      {encodingMp3Id === rec.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>MP3</span>
                    </button>

                    {rec.audioBlob && (
                      <button
                        type="button"
                        onClick={() => void downloadRecordWav(rec)}
                        aria-label={`${t(locale, 'downloadWav')}: ${rec.title}`}
                        className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>WAV</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => downloadRecordSrt(rec)}
                      aria-label={`${t(locale, 'downloadSrt')}: ${rec.title}`}
                      className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
                    >
                      <Captions className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>SRT</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onDeleteRecord(rec.id);
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          next.delete(rec.id);
                          return next;
                        });
                      }}
                      aria-label={`${t(locale, 'deleteItem')}: ${rec.title}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] transition-colors hover:border-[var(--status-danger)] hover:text-[var(--status-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
