import { useEffect, useRef } from 'react';
import { Coins, X } from 'lucide-react';
import { formatCredits } from '../utils/creditFormat';

interface InsufficientCreditsModalProps {
  required: number;
  balance: number;
  onTopUp: () => void;
  onClose: () => void;
}

/** Pops up wherever the user is when a paid call answers 402 INSUFFICIENT_CREDITS. */
export function InsufficientCreditsModal({ required, balance, onTopUp, onClose }: InsufficientCreditsModalProps) {
  const topUpRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    topUpRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="insufficient-credits-title"
        className="w-full max-w-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="insufficient-credits-title" className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
            <Coins className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            เครดิตไม่พอ
          </h2>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <dl className="mt-4 space-y-1.5 text-sm">
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">ต้องใช้</dt>
            <dd className="font-mono-num font-semibold text-[var(--text-primary)]">{formatCredits(required)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-[var(--text-secondary)]">คงเหลือ</dt>
            <dd className="font-mono-num font-semibold text-[var(--status-danger)]">{formatCredits(balance)}</dd>
          </div>
        </dl>
        <div className="mt-5 flex gap-2">
          <button
            ref={topUpRef}
            type="button"
            onClick={onTopUp}
            className="inline-flex h-10 flex-1 items-center justify-center rounded-md bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
          >
            เติมเครดิต
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-md border border-[var(--border-hairline)] px-4 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
