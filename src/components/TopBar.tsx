import { useState, type ReactNode } from 'react';
import { ArrowLeft, Coins, Download, LogOut, Menu, Settings, X } from 'lucide-react';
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
  /** Theme + language switchers, shown inside the phone menu. */
  displayControls?: ReactNode;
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
  displayControls,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const goTo = (tab: StudioTab) => {
    setMenuOpen(false);
    onTabChange(tab);
  };
  const navItems: Array<{ id: StudioTab; label: string; count?: number }> = [
    { id: 'studio', label: t(locale, 'navStudio') },
    {
      id: 'voices',
      label: t(locale, 'navVoices'),
      count: customVoiceCount > 0 ? customVoiceCount : undefined,
    },
    {
      id: 'history',
      label: t(locale, 'navHistory'),
      count: historyCount > 0 ? historyCount : undefined,
    },
    { id: 'keys', label: t(locale, 'navKeys') },
    ...(role === 'owner'
      ? [
          {
            id: 'bot' as const,
            label: t(locale, 'navBot'),
            count: botHistoryCount > 0 ? botHistoryCount : undefined,
          },
          { id: 'admin' as const, label: t(locale, 'navAdmin') },
        ]
      : []),
    ...(role === 'user'
      ? [{ id: 'credits' as const, label: t(locale, 'navCredits') }]
      : []),
  ];

  return (
    <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] sticky top-0 z-30">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 sm:gap-6 sm:px-6">
        {/* Zone 1: Brand Wordmark with Custom App Icon */}
        <button
          type="button"
          onClick={() => goTo('studio')}
          className="font-display flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap"
        >
          {activeTab !== 'studio' && <ArrowLeft className="h-5 w-5 lg:hidden" aria-hidden="true" />}
          <img
            src="/pwa-192x192.png"
            alt=""
            aria-hidden="true"
            className={`h-7 w-7 rounded-md border border-[var(--border-hairline)] object-cover ${activeTab !== 'studio' ? 'hidden lg:block' : ''}`}
          />
          <span className={activeTab !== 'studio' ? 'hidden lg:inline' : ''}>{t(locale, 'brand')}</span>
          {activeTab !== 'studio' && <span className="lg:hidden">{t(locale, 'backToStudio')}</span>}
        </button>

        {/* Zone 2: Clean Single-Line Text Navigation Links */}
        <nav aria-label="Primary" className="hidden items-center gap-6 lg:flex">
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
          <div className="hidden lg:block">
            <PWAInstallButton locale={locale} />
          </div>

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
            className="hidden h-9 items-center gap-2 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 lg:inline-flex"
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
              className="hidden lg:inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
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
              className="hidden lg:inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">{t(locale, 'signOutBtn')}</span>
            </button>
          )}

          <button
            type="button"
            id="btn-mobile-menu"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={t(locale, menuOpen ? 'menuClose' : 'menuOpen')}
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-[var(--text-primary)] lg:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <>
          <div className="fixed inset-x-0 top-14 bottom-0 bg-black/50 lg:hidden" aria-hidden="true" onClick={() => setMenuOpen(false)} />
          <div
            id="mobile-menu"
            className="absolute inset-x-0 top-full max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pb-4 lg:hidden"
          >
            <nav aria-label="Mobile navigation" className="divide-y divide-[var(--border-hairline)]">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => goTo(item.id)}
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  className={`flex h-12 w-full items-center justify-between text-left text-sm font-medium ${
                    activeTab === item.id ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.count !== undefined && (
                    <span className="font-mono-num text-xs text-[var(--text-secondary)]">{item.count}</span>
                  )}
                </button>
              ))}
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="flex h-12 w-full items-center gap-2.5 text-left text-sm font-medium text-[var(--text-primary)]"
                >
                  <Settings className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                  {locale === 'th' ? 'ตั้งค่าบัญชี' : 'Account settings'}
                </button>
              )}
              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex h-12 w-full items-center gap-2.5 text-left text-sm font-medium text-[var(--text-primary)]"
                >
                  <LogOut className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span className="truncate">
                    {t(locale, 'signOutBtn')}
                    {userEmail ? ` (${userEmail})` : ''}
                  </span>
                </button>
              )}
            </nav>
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
              {displayControls}
              <PWAInstallButton locale={locale} />
            </div>
          </div>
        </>
      )}
    </header>
  );
}
