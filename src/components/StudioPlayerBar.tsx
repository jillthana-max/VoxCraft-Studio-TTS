import { useEffect, useRef, useState } from 'react';
import { Captions, Download, Loader2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { isSafeStorageUrl } from '../shared/cloudHelpers';
import type { AppLocale, HistoryRecord } from '../shared/types';
import {
  downloadRecordMp3,
  downloadRecordSrt,
  downloadRecordWav,
  extractWaveformPeaks,
  formatDuration,
} from '../utils/audioClient';
import { t } from '../utils/i18n';
import { StepTitle } from './StepTitle';

interface StudioPlayerBarProps {
  locale: AppLocale;
  track: HistoryRecord | null;
  autoPlaySignal: number;
  isPlayingExternal: boolean;
  onPlayingChange: (playing: boolean) => void;
  /** Phone layout: step 3 of the studio. */
  compact: boolean;
  inStudio: boolean;
  historyCount: number;
  onOpenHistory: () => void;
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5];

export function StudioPlayerBar({
  locale,
  track,
  autoPlaySignal,
  isPlayingExternal,
  onPlayingChange,
  compact,
  inStudio,
  historyCount,
  onOpenHistory,
}: StudioPlayerBarProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>(() =>
    Array.from({ length: 48 }, (_, i) => 0.2 + 0.5 * Math.abs(Math.sin(i * 0.4))),
  );
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isEncodingMp3, setIsEncodingMp3] = useState(false);

  // Load new track blob URL or verified Firebase Storage URL and extract waveform peaks
  useEffect(() => {
    if (!track) {
      setObjectUrl(null);
      setCurrentTime(0);
      setDuration(0);
      return;
    }

    if (track.audioBlob) {
      const url = URL.createObjectURL(track.audioBlob);
      setObjectUrl(url);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);

      let cancelled = false;
      extractWaveformPeaks(track.audioBlob, 48).then((p) => {
        if (!cancelled) setPeaks(p);
      });

      return () => {
        cancelled = true;
        URL.revokeObjectURL(url);
      };
    }

    if (isSafeStorageUrl(track.audioUrl)) {
      setObjectUrl(track.audioUrl!);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      setPeaks(
        Array.from({ length: 48 }, (_, i) => 0.22 + 0.58 * Math.abs(Math.sin((i + 1) * 0.42))),
      );
      return;
    }

    setObjectUrl(null);
  }, [track]);

  // Trigger autoplay when requested (e.g., immediately after synthesis or clicking Play in History)
  useEffect(() => {
    if (!audioRef.current || !objectUrl || autoPlaySignal === 0) return;
    const el = audioRef.current;
    el.currentTime = 0;
    el.playbackRate = PLAYBACK_RATES[rateIndex];
    el.play()
      .then(() => onPlayingChange(true))
      .catch((err: unknown) => {
        // AbortError = the previous track was replaced by this one; the new play() reports its own result
        if ((err as { name?: string }).name !== 'AbortError') onPlayingChange(false);
      });
  }, [autoPlaySignal, objectUrl]);

  // Sync external pause/play toggle. Not on objectUrl: a new track arrives while isPlayingExternal is
  // still false, and reacting to that would pause the autoplay started just above.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !objectUrl) return;
    if (isPlayingExternal && el.paused) {
      el.play().catch(() => onPlayingChange(false));
    } else if (!isPlayingExternal && !el.paused) {
      el.pause();
    }
  }, [isPlayingExternal]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[rateIndex];
    }
  }, [rateIndex]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !track) return;
    if (el.paused) {
      el.play()
        .then(() => onPlayingChange(true))
        .catch(() => onPlayingChange(false));
    } else {
      el.pause();
      onPlayingChange(false);
    }
  };

  const handleSeek = (ratio: number) => {
    const el = audioRef.current;
    const total = duration || el?.duration || 0;
    if (!el || total <= 0) return;
    const next = Math.max(0, Math.min(total, ratio * total));
    el.currentTime = next;
    setCurrentTime(next);
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const downloadMp3 = async () => {
    if (!track) return;
    setIsEncodingMp3(true);
    try {
      await downloadRecordMp3(track);
    } finally {
      setIsEncodingMp3(false);
    }
  };

  const compactDock = (
    <div className="mx-auto flex h-[calc(var(--dock-h)-1px)] max-w-2xl flex-col justify-center gap-1 px-4">
      {inStudio && (
        <div className="flex h-6 items-center justify-between gap-3">
          <StepTitle step={3} label={t(locale, 'stepListen')} />
          {historyCount > 0 && (
            <button
              type="button"
              onClick={onOpenHistory}
              className="-my-2.5 inline-flex h-11 items-center text-xs font-semibold text-[var(--accent)]"
            >
              {t(locale, 'allRecordings')} ({historyCount})
            </button>
          )}
        </div>
      )}

      {track ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={t(locale, isPlayingExternal ? 'pauseAudio' : 'playAudio')}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
          >
            {isPlayingExternal ? (
              <Pause className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Play className="h-6 w-6 translate-x-0.5" aria-hidden="true" />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[var(--text-primary)]">{track.title}</p>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(progress * 1000)}
              onChange={(e) => handleSeek(Number(e.target.value) / 1000)}
              aria-label={t(locale, 'seekAudio')}
              aria-valuetext={`${formatDuration(currentTime)} / ${formatDuration(duration)}`}
              className="studio-range block h-6 w-full"
            />
            <p className="font-mono-num text-xs leading-none text-[var(--text-secondary)]">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </p>
          </div>
          <button
            type="button"
            disabled={isEncodingMp3 || (!track.audioBlob && !track.audioUrl)}
            onClick={() => void downloadMp3()}
            aria-label={t(locale, 'downloadMp3')}
            className="inline-flex h-12 w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] text-[10px] font-semibold text-[var(--text-primary)] disabled:opacity-40"
          >
            {isEncodingMp3 ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            MP3
          </button>
        </div>
      ) : (
        <p className="flex h-14 items-center text-sm text-[var(--text-secondary)]">{t(locale, 'listenEmpty')}</p>
      )}
    </div>
  );

  return (
    <div
      data-testid="studio-player-bar"
      className={`fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] ${
        compact && !track && !inStudio ? 'hidden' : ''
      }`}
    >
      <audio
        ref={audioRef}
        src={objectUrl ?? undefined}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => onPlayingChange(false)}
      />

      {compact ? compactDock : (
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-4 px-4 sm:px-6">
        {/* Play/Pause Button */}
        <button
          type="button"
          onClick={togglePlay}
          disabled={!track}
          aria-label={isPlayingExternal ? 'Pause audio' : 'Play audio'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isPlayingExternal ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4 translate-x-0.5" aria-hidden="true" />
          )}
        </button>

        {/* Track Info */}
        <div className="min-w-0 flex-1 sm:max-w-xs">
          {track ? (
            <>
              <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                {track.title}
              </p>
              <p className="truncate text-xs text-[var(--text-muted)]">
                {track.voiceName}
                <span aria-hidden="true"> · </span>
                <span className="font-mono-num">{track.model.replace('gemini-', '')}</span>
              </p>
            </>
          ) : (
            <p className="truncate text-xs text-[var(--text-muted)]">
              {t(locale, 'playerIdle')}
            </p>
          )}
        </div>

        {/* Interactive Waveform Scrubber */}
        <div className="hidden flex-1 items-center gap-3 md:flex">
          <span className="font-mono-num w-10 text-right text-xs text-[var(--text-secondary)]">
            {formatDuration(currentTime)}
          </span>

          <div
            role="slider"
            tabIndex={track ? 0 : -1}
            aria-label="Seek audio position"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleSeek((e.clientX - rect.left) / rect.width);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') handleSeek(Math.min(1, progress + 0.05));
              if (e.key === 'ArrowLeft') handleSeek(Math.max(0, progress - 0.05));
            }}
            className="flex h-9 flex-1 cursor-pointer items-center gap-[3px] px-1"
          >
            {peaks.map((amp, idx) => {
              const barRatio = idx / peaks.length;
              const isPlayed = track && barRatio <= progress;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.round(amp * 100)}%` }}
                  className="flex-1 rounded-[1px] transition-colors duration-100"
                  data-active={isPlayed ? 'true' : 'false'}
                >
                  <span
                    className="block h-full w-full rounded-[1px]"
                    style={{
                      backgroundColor: isPlayed ? 'var(--wave-active)' : 'var(--wave-idle)',
                    }}
                  />
                </span>
              );
            })}
          </div>

          <span className="font-mono-num w-10 text-xs text-[var(--text-muted)]">
            {formatDuration(duration)}
          </span>
        </div>

        {/* Playback Rate, Mute & Quick Download */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={!track}
            onClick={() => setRateIndex((i) => (i + 1) % PLAYBACK_RATES.length)}
            aria-label={t(locale, 'playbackSpeed')}
            className="font-mono-num hidden h-8 items-center rounded border border-[var(--border-hairline)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 sm:inline-flex"
          >
            {PLAYBACK_RATES[rateIndex]}x
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="hidden h-8 w-8 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 sm:inline-flex"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            disabled={!track || isEncodingMp3 || (!track.audioBlob && !track.audioUrl)}
            onClick={() => void downloadMp3()}
            aria-label={t(locale, 'downloadMp3')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            {isEncodingMp3 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>MP3</span>
          </button>

          <button
            type="button"
            disabled={!track || !track.audioBlob}
            onClick={() => {
              if (!track) return;
              void downloadRecordWav(track);
            }}
            aria-label={t(locale, 'downloadWav')}
            title={
              track && !track.audioBlob
                ? locale === 'th'
                  ? 'ไฟล์บน Cloud เก็บเป็น MP3 — กดปุ่ม MP3 เพื่อดาวน์โหลด'
                  : 'Cloud recordings are stored as MP3 — use MP3 download'
                : t(locale, 'downloadWav')
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">WAV</span>
          </button>

          <button
            type="button"
            disabled={!track}
            onClick={() => track && downloadRecordSrt(track)}
            aria-label={t(locale, 'downloadSrt')}
            title={t(locale, 'downloadSrt')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Captions className="h-3.5 w-3.5" aria-hidden="true" />
            <span>SRT</span>
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
