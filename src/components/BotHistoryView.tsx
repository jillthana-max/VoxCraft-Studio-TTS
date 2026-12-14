import { useMemo, useState } from 'react';
import {
  Bot,
  Clock,
  Cloud,
  Download,
  HardDrive,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { AppLocale } from '../shared/types';
import type { BotHistoryRecord, BotHistoryResponse } from '../server/botArchiveUtils';
import { getDaysRemainingBeforePurge } from '../server/botArchiveUtils';
import { formatThb, formatUsd } from '../shared/costUtils';
import { formatBytes, formatDuration, formatTimestamp } from '../utils/audioClient';
import { t } from '../utils/i18n';

interface BotHistoryViewProps {
  locale: AppLocale;
  data: BotHistoryResponse | null;
  isLoading: boolean;
  error: string | null;
  activeTrackId: string | null;
  isPlaying: boolean;
  loadingAudioId: string | null;
  downloadingId: string | null;
  onRefresh: (forceCleanup?: boolean) => void;
  onPlayRecord: (record: BotHistoryRecord) => void;
  onTogglePause: () => void;
  onDownloadRecord: (record: BotHistoryRecord) => void;
  onDeleteRecord: (id: string) => void;
  onClearAllRecords: () => void;
  onResetUsage: () => void;
}

export function BotHistoryView({
  locale,
  data,
  isLoading,
  error,
  activeTrackId,
  isPlaying,
  loadingAudioId,
  downloadingId,
  onRefresh,
  onPlayRecord,
  onTogglePause,
  onDownloadRecord,
  onDeleteRecord,
  onClearAllRecords,
  onResetUsage,
}: BotHistoryViewProps) {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'mcp' | 'api'>('all');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmResetCost, setConfirmResetCost] = useState(false);

  const records = data?.records ?? [];
  const usage = data?.usage;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((rec) => {
      if (sourceFilter !== 'all' && rec.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        rec.title.toLowerCase().includes(q) ||
        rec.text.toLowerCase().includes(q) ||
        rec.voiceUsed.toLowerCase().includes(q) ||
        rec.modelUsed.toLowerCase().includes(q)
      );
    });
  }, [records, query, sourceFilter]);

  return (
    <section aria-labelledby="bot-history-heading" className="space-y-6">
      {/* Header & Top Actions */}
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            id="bot-history-heading"
            className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]"
          >
            {t(locale, 'botHistoryTitle')}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t(locale, 'botHistorySubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRefresh(true)}
            disabled={isLoading}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t(locale, 'botRefreshBtn')}</span>
          </button>

          {!confirmResetCost ? (
            <button
              type="button"
              onClick={() => setConfirmResetCost(true)}
              disabled={!usage || usage.totalCalls === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t(locale, 'botResetCostBtn')}</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onResetUsage();
                  setConfirmResetCost(false);
                }}
                className="inline-flex h-9 items-center rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] whitespace-nowrap"
              >
                {t(locale, 'botConfirmResetCost')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetCost(false)}
                className="inline-flex h-9 items-center rounded-md border border-[var(--border-hairline)] px-2.5 text-xs text-[var(--text-secondary)] whitespace-nowrap"
              >
                {locale === 'th' ? 'ยกเลิก' : 'Cancel'}
              </button>
            </div>
          )}

          {records.length > 0 &&
            (!confirmClearAll ? (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--status-danger)] hover:text-[var(--status-danger)] whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t(locale, 'botClearFilesBtn')}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearAllRecords();
                    setConfirmClearAll(false);
                  }}
                  className="inline-flex h-9 items-center rounded-md bg-[var(--status-danger)] px-3 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {locale === 'th' ? 'ยืนยันลบไฟล์บอททั้งหมด' : 'Confirm Clear All'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--border-hairline)] px-2.5 text-xs text-[var(--text-secondary)] whitespace-nowrap"
                >
                  {locale === 'th' ? 'ยกเลิก' : 'Cancel'}
                </button>
              </div>
            ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--status-danger)]"
        >
          {error}
        </div>
      )}

      {/* 4-Card KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {t(locale, 'botCostMonth')} {usage?.monthKey ? `(${usage.monthKey})` : ''}
          </p>
          <p className="font-mono-num mt-1.5 text-xl font-bold text-[var(--text-primary)]">
            {formatThb(usage?.monthCostThb ?? 0)}
          </p>
          <p className="font-mono-num mt-0.5 text-xs text-[var(--text-secondary)]">
            {formatUsd(usage?.monthCostUsd ?? 0)} · {usage?.monthCalls ?? 0}{' '}
            {t(locale, 'costCallsUnit')}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {t(locale, 'botCostTotal')}
          </p>
          <p className="font-mono-num mt-1.5 text-xl font-bold text-[var(--accent)]">
            {formatThb(usage?.totalCostThb ?? 0)}
          </p>
          <p className="font-mono-num mt-0.5 text-xs text-[var(--text-secondary)]">
            {formatUsd(usage?.totalCostUsd ?? 0)} · {usage?.totalCalls ?? 0}{' '}
            {t(locale, 'costCallsUnit')}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {t(locale, 'botSavedFilesLabel')}
          </p>
          <p className="font-mono-num mt-1.5 text-xl font-bold text-[var(--text-primary)]">
            {records.length}
          </p>
          <p className="font-mono-num mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            {data?.storageBackend === 'cloud' ? (
              <Cloud className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            ) : (
              <HardDrive className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
            )}
            <span>{formatBytes(data?.totalStorageBytes ?? 0)}</span>
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {t(locale, 'botRetentionTitle')}
          </p>
          <p className="font-mono-num mt-1.5 text-xl font-bold text-[var(--text-primary)]">
            {data?.retentionDays ?? 30} {t(locale, 'botDaysUnit')}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-[var(--text-secondary)]">
            <Clock className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>{t(locale, 'botRetentionNote')}</span>
          </p>
        </div>
      </div>

      {/* Subtle Cloud Backend Status Notice if running on temporary memory fallback */}
      {data && data.storageBackend === 'memory' && (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
          {t(locale, 'botMemoryFallbackNotice')}
        </div>
      )}

      {/* Records Section */}
      {isLoading && !data ? (
        <div className="flex items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16 text-sm text-[var(--text-secondary)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
          <span>{t(locale, 'botLoading')}</span>
        </div>
      ) : records.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-16 text-center">
          <Bot className="h-9 w-9 text-[var(--accent)]" aria-hidden="true" />
          <p className="font-display mt-3 text-lg font-semibold text-[var(--text-primary)]">
            {t(locale, 'botEmptyTitle')}
          </p>
          <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
            {t(locale, 'botEmptyDesc')}
          </p>
        </div>
      ) : (
        <>
          {/* Search & Source Filter */}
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
                placeholder={t(locale, 'botSearchPlaceholder')}
                aria-label={t(locale, 'botSearchPlaceholder')}
                className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>

            <div
              role="group"
              aria-label="Filter bot history by source"
              className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-0.5"
            >
              {(['all', 'mcp', 'api'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`rounded px-3 py-1.5 text-xs font-medium uppercase transition-colors whitespace-nowrap ${
                    sourceFilter === src
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {src === 'all' ? t(locale, 'filterAll') : src === 'mcp' ? 'MCP' : 'REST API'}
                </button>
              ))}
            </div>
          </div>

          {/* High-Density Bot Audio List */}
          <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {filtered.map((rec) => {
              const isCurrent = activeTrackId === rec.id;
              const isFetchingThis = loadingAudioId === rec.id;
              const isDownloadingThis = downloadingId === rec.id;
              const daysLeft = getDaysRemainingBeforePurge(rec.createdAtMs);

              return (
                <div
                  key={rec.id}
                  className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface-alt)] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <button
                      type="button"
                      disabled={!rec.hasAudio || isFetchingThis}
                      onClick={() => (isCurrent ? onTogglePause() : onPlayRecord(rec))}
                      aria-label={
                        isCurrent && isPlaying
                          ? `Pause bot audio '${rec.title}'`
                          : `Play bot audio '${rec.title}'`
                      }
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-45 ${
                        isCurrent
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                      }`}
                    >
                      {isFetchingThis ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isCurrent && isPlaying ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-0.5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {rec.title}
                        </p>
                        <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase text-[var(--accent)]">
                          {rec.source}
                        </span>
                      </div>

                      <p className="mt-0.5 line-clamp-2 text-xs text-[var(--text-secondary)]">
                        {rec.textPreview || rec.text}
                      </p>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                        <span>{rec.voiceUsed}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{rec.modelUsed.replace('gemini-', '')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num uppercase">{rec.format}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{formatDuration(rec.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{formatBytes(rec.fileSizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num font-medium text-[var(--text-secondary)]">
                          {formatThb(rec.usage.estimatedCostThb)} ({formatUsd(rec.usage.estimatedCostUsd)})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {formatTimestamp(rec.createdAtMs, locale)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--text-secondary)]">
                          {locale === 'th'
                            ? `ลบอัตโนมัติใน ${daysLeft} วัน`
                            : `Auto-deletes in ${daysLeft}d`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 pl-12 sm:pl-0">
                    <button
                      type="button"
                      disabled={!rec.hasAudio || isDownloadingThis}
                      onClick={() => onDownloadRecord(rec)}
                      aria-label={`${t(locale, 'botRedownloadBtn')}: ${rec.title}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:opacity-45 whitespace-nowrap"
                    >
                      {isDownloadingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{rec.format.toUpperCase()}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteRecord(rec.id)}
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
