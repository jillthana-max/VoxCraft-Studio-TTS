import { Coins, Download, LogOut, Settings } from 'lucide-react';
import type { AppLocale, ClientRole, StudioTab } from '../shared/types';
import { formatCredits } from '../utils/creditFormat';
import { t } from '../utils/i18n';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  locale: AppLocale;
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  historyCount: number;
  customVoiceCount: number;
  botHistoryCount: number;
  hasLatestAudio: boolean;
  onDownloadLatest: () => void;
  userEmail?: string | null;
  onSignOut?: () => void;
  onOpenSettings?: () => void;
  role?: ClientRole | null;
  /** Shown as a chip for paying users; null hides it. */
  creditBalance?: number | null;
}

export function TopBar({
  locale,
  activeTab,
  onTabChange,
  historyCount,
  customVoiceCount,
  botHistoryCount,
  hasLatestAudio,
  onDownloadLatest,
  userEmail,
  onSignOut,
  onOpenSettings,
  role,
  creditBalance,
}: TopBarProps) {
  const navItems: Array<{ id: StudioTab; label: string; shortLabel: string; count?: number }> = [
    { id: 'studio', label: t(locale, 'navStudio'), shortLabel: t(locale, 'navStudioShort') },
    {
      id: 'voices',
      label: t(locale, 'navVoices'),
      shortLabel: t(locale, 'navVoicesShort'),
      count: customVoiceCount > 0 ? customVoiceCount : undefined,
    },
    {
      id: 'history',
      label: t(locale, 'navHistory'),
      shortLabel: t(locale, 'navHistoryShort'),
      count: historyCount > 0 ? historyCount : undefined,
    },
    { id: 'keys', label: t(locale, 'navKeys'), shortLabel: t(locale, 'navKeysShort') },
    ...(role === 'owner'
      ? [
          {
            id: 'bot' as const,
            label: t(locale, 'navBot'),
            shortLabel: t(locale, 'navBotShort'),
            count: botHistoryCount > 0 ? botHistoryCount : undefined,
          },
          { id: 'admin' as const, label: t(locale, 'navAdmin'), shortLabel: t(locale, 'navAdminShort') },
        ]
      : []),
    ...(role === 'user'
      ? [{ id: 'credits' as const, label: t(locale, 'navCredits'), shortLabel: t(locale, 'navCreditsShort') }]
      : []),
  ];

  return (
    <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] md:sticky md:top-0 md:z-30">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 sm:gap-6 sm:px-6">
        {/* Zone 1: Brand Wordmark with Custom App Icon */}
        <button
          type="button"
          onClick={() => onTabChange('studio')}
          className="font-display flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap"
        >
          <img
            src="/pwa-192x192.png"
            alt=""
            aria-hidden="true"
            className="h-7 w-7 rounded-md border border-[var(--border-hairline)] object-cover"
          />
          <span>{t(locale, 'brand')}</span>
        </button>

        {/* Zone 2: Clean Single-Line Text Navigation Links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-6">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-14 items-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== undefined && (
                  <span className="font-mono-num text-xs text-[var(--text-muted)]">
                    ({item.count})
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--accent)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: PWA Install + Download Latest + Sign-Out */}
        <div className="flex shrink-0 items-center gap-2">
          <PWAInstallButton locale={locale} />

          {role === 'user' && typeof creditBalance === 'number' && (
            <button
              type="button"
              onClick={() => onTabChange('credits')}
              title={t(locale, 'navCredits')}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] whitespace-nowrap shrink-0"
            >
              <Coins className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span className="font-mono-num">{formatCredits(creditBalance)}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onDownloadLatest}
            disabled={!hasLatestAudio}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t(locale, 'downloadLatest')}</span>
          </button>

          {onOpenSettings && (
            <button
              type="button"
              id="btn-header-settings"
              onClick={onOpenSettings}
              title={locale === 'th' ? 'ตั้งค่าบัญชีและความเป็นส่วนตัว' : 'Account & Privacy Settings'}
              aria-label={locale === 'th' ? 'ตั้งค่า' : 'Settings'}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">{locale === 'th' ? 'ตั้งค่า' : 'Settings'}</span>
            </button>
          )}

          {onSignOut && (
            <button
              type="button"
              id="btn-header-signout"
              onClick={onSignOut}
              title={userEmail ? `${t(locale, 'signOutBtn')} (${userEmail})` : t(locale, 'signOutBtn')}
              aria-label={t(locale, 'signOutBtn')}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">{t(locale, 'signOutBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Mobile Navigation Row (4 concise tabs fit comfortably on 390px) */}
      <nav
        aria-label="Mobile navigation"
        className="flex items-center border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 md:hidden"
      >
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex-1 py-2.5 text-center text-xs font-medium transition-colors whitespace-nowrap truncate px-1 ${
                isActive ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              {item.shortLabel}
              {item.count !== undefined ? ` (${item.count})` : ''}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--accent)]"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
