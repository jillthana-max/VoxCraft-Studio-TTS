import { Loader2, Lock, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AppLocale } from '../shared/types';
import { t } from '../utils/i18n';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  locale: AppLocale;
  status: 'checking' | 'unauthenticated' | 'unauthorized';
  signedInEmail?: string | null;
  authError: string | null;
  isSigningIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSetLocale: (locale: AppLocale) => void;
  onOpenLegal?: (docId: 'terms' | 'privacy') => void;
}

export function AuthGate({
  locale,
  status,
  signedInEmail,
  authError,
  isSigningIn,
  onSignIn,
  onSignOut,
  onSetLocale,
  onOpenLegal,
}: AuthGateProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-10 text-[var(--text-primary)]">
      {/* Subtle Top Utility Strip: Install App + Language Switcher */}
      <div className="fixed top-4 right-4 flex items-center gap-2">
        <PWAInstallButton locale={locale} />
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
          {(['th', 'en'] as const).map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => onSetLocale(loc)}
              aria-pressed={locale === loc}
              className={`rounded px-2.5 py-1 text-xs font-semibold uppercase transition-colors ${
                locale === loc
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {loc}
            </button>
          ))}
        </div>
      </div>

      <div className="w-full max-w-md rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8">
        {/* Studio Brand */}
        <div className="mb-6 flex items-center gap-3 border-b border-[var(--border-hairline)] pb-5">
          <img
            src="/pwa-192x192.png"
            alt="VoxCraft Studio"
            className="h-11 w-11 shrink-0 rounded-lg border border-[var(--border-strong)] object-cover"
          />
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)]">
              VoxCraft Studio
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              {t(locale, 'authSubtitle')}
            </p>
          </div>
        </div>

        {status === 'checking' && (
          <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--accent)]" aria-hidden="true" />
            <p className="text-sm text-[var(--text-secondary)]">
              {t(locale, 'authChecking')}
            </p>
          </div>
        )}

        {status === 'unauthenticated' && (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <Lock className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                <span>{t(locale, 'authTitle')}</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {t(locale, 'authDescription')}
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface-alt)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--status-danger)]"
              >
                {authError}
              </div>
            )}

            <button
              type="button"
              id="btn-google-signin"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-md bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSigningIn ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.33-5.27 4.33-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.21 14.69 3.3 12.17 3.3 7.16 3.3 3.1 7.36 3.1 12.5s4.06 9.2 9.07 9.2c5.23 0 8.71-3.68 8.71-8.86 0-.6-.06-1.15-.17-1.74z"
                  />
                </svg>
              )}
              <span>{isSigningIn ? t(locale, 'authSigningIn') : t(locale, 'authSignInGoogle')}</span>
            </button>

            <div className="space-y-2 border-t border-[var(--border-hairline)] pt-4 text-[11px] text-[var(--text-muted)]">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>{t(locale, 'authGuardNote1')}</span>
              </div>
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <span>{t(locale, 'authGuardNote2')}</span>
              </div>
            </div>
          </div>
        )}

        {status === 'unauthorized' && (
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface-alt)] p-4">
              <ShieldAlert
                className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-danger)]"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {t(locale, 'authDeniedTitle')}
                </h2>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {t(locale, 'authDeniedDesc')}
                </p>
                {signedInEmail && (
                  <p className="font-mono-num pt-1 text-xs text-[var(--text-muted)]">
                    {signedInEmail}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              id="btn-switch-account"
              onClick={onSignOut}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{t(locale, 'authSwitchAccount')}</span>
            </button>
          </div>
        )}
      </div>

      {onOpenLegal && (
        <footer className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => onOpenLegal('terms')}
            className="underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
          >
            เงื่อนไขการใช้งาน
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onOpenLegal('privacy')}
            className="underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
          >
            นโยบายความเป็นส่วนตัว
          </button>
        </footer>
      )}
    </div>
  );
}
