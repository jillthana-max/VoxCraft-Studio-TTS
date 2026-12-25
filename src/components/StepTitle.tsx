/** Numbered heading of the three phone-studio steps: voice → text → listen. */
export function StepTitle({ step, label }: { step: 1 | 2 | 3; label: string }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
      <span
        aria-hidden="true"
        className="font-mono-num inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs text-[var(--accent-ink)]"
      >
        {step}
      </span>
      {label}
    </h2>
  );
}
