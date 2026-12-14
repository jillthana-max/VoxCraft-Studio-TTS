import { useState } from 'react';
import { Smartphone, Share, X, WifiOff } from 'lucide-react';
import type { AppLocale } from '../shared/types';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { t } from '../utils/i18n';

interface PWAInstallButtonProps {
  locale: AppLocale;
}

export function PWAInstallButton({ locale }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label={t(locale, 'pwaInstallBtn')}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
        <span className="hidden sm:inline">{t(locale, 'pwaInstallBtn')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label={t(locale, 'pwaInstallIOSBtn')}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap shrink-0"
        >
          <Smartphone className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span className="hidden sm:inline">{t(locale, 'pwaInstallBtn')}</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          >
            <div className="w-full max-w-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/apple-touch-icon.png"
                    alt="VoxCraft Studio"
                    className="h-10 w-10 rounded-lg border border-[var(--border-hairline)]"
                  />
                  <div>
                    <h3
                      id="ios-install-title"
                      className="font-display text-sm font-bold text-[var(--text-primary)]"
                    >
                      {t(locale, 'pwaIOSTitle')}
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">VoxCraft Studio</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t(locale, 'voicePickerClose')}
                  className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <ol className="mt-4 space-y-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-semibold text-[var(--accent)]">1.</span>
                  <span>
                    {t(locale, 'pwaIOSStep1')}{' '}
                    <Share className="inline h-3.5 w-3.5 align-text-bottom text-[var(--accent)]" />
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-semibold text-[var(--accent)]">2.</span>
                  <span>{t(locale, 'pwaIOSStep2')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-semibold text-[var(--accent)]">3.</span>
                  <span>{t(locale, 'pwaIOSStep3')}</span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 h-9 w-full rounded-md bg-[var(--accent)] text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                {t(locale, 'voicePickerClose')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator({ locale }: { locale: AppLocale }) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 text-[var(--status-danger)]" aria-hidden="true" />
      <span>{t(locale, 'pwaOfflineNotice')}</span>
    </div>
  );
}
