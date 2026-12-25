import { useCallback, useEffect, useState } from 'react';
import { Share } from 'lucide-react';
import type { AppLocale } from '../shared/types';
import { t } from '../utils/i18n';
import { FILE_READY_EVENT, saveFile } from '../utils/saveFile';
import { BottomSheet } from './BottomSheet';

/** iPhone only: a file took too long to prepare, so iOS needs one more tap to open its share sheet. */
export function SaveFilePrompt({ locale }: { locale: AppLocale }) {
  const [file, setFile] = useState<File | null>(null);
  const close = useCallback(() => setFile(null), []);

  useEffect(() => {
    const onReady = (e: Event) => setFile((e as CustomEvent<File>).detail);
    window.addEventListener(FILE_READY_EVENT, onReady);
    return () => window.removeEventListener(FILE_READY_EVENT, onReady);
  }, []);

  if (!file) return null;
  return (
    <BottomSheet title={t(locale, 'fileReadyTitle')} closeLabel={t(locale, 'fileReadyClose')} onClose={close}>
      <p className="break-all text-sm text-[var(--text-secondary)]">{file.name}</p>
      <button
        type="button"
        id="btn-save-ready-file"
        onClick={() => {
          setFile(null);
          void saveFile(file, file.name);
        }}
        className="inline-flex h-13 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-5 text-base font-semibold text-[var(--accent-ink)]"
      >
        <Share className="h-5 w-5" aria-hidden="true" />
        {t(locale, 'fileReadySave')}
      </button>
      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{t(locale, 'fileReadyHint')}</p>
    </BottomSheet>
  );
}
