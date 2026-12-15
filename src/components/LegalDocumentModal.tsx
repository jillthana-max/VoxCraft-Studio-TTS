import { Fragment } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';
import { TERMS_OF_SERVICE_TH } from '../shared/legal/terms';
import { PRIVACY_POLICY_TH } from '../shared/legal/privacy';
import { resolveLegalParagraphParts } from '../shared/legal/contact';
import { useLegalContactEmail } from '../hooks/useLegalContactEmail';

interface LegalDocumentModalProps {
  docId: 'terms' | 'privacy';
  onSwitchDoc: (docId: 'terms' | 'privacy') => void;
  onClose: () => void;
}

export function LegalDocumentModal({ docId, onSwitchDoc, onClose }: LegalDocumentModalProps) {
  const doc = docId === 'terms' ? TERMS_OF_SERVICE_TH : PRIVACY_POLICY_TH;
  const contactEmail = useLegalContactEmail();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-doc-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Tab Switcher */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchDoc('terms')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                docId === 'terms'
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>เงื่อนไขการใช้งาน</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchDoc('privacy')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                docId === 'privacy'
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>นโยบายความเป็นส่วนตัว</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิด"
            className="rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm leading-relaxed">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="legal-doc-title" className="font-display text-lg font-bold text-[var(--text-primary)]">
                {doc.titleTh}
              </h2>
              {doc.isDraft && (
                <span className="rounded border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                  ฉบับร่าง (Draft)
                </span>
              )}
              <span className="font-mono-num text-xs text-[var(--text-muted)]">
                เวอร์ชัน {doc.version} · อัปเดต {doc.updatedDate}
              </span>
            </div>

            {doc.isDraft && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
                {doc.draftBannerTh}
              </div>
            )}
          </div>

          <div className="space-y-5">
            {doc.sections.map((section) => (
              <section key={section.heading} className="space-y-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{section.heading}</h3>
                {section.paragraphs.map((p, idx) => (
                  <p key={idx} className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {resolveLegalParagraphParts(p, contactEmail).map((part, partIdx) =>
                      part.type === 'email' ? (
                        <a
                          key={partIdx}
                          href={`mailto:${part.email}`}
                          className="font-mono-num text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
                        >
                          {part.email}
                        </a>
                      ) : (
                        <Fragment key={partIdx}>{part.text}</Fragment>
                      ),
                    )}
                  </p>
                ))}
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {section.bullets.map((b, idx) => (
                      <li key={idx}>{b}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-[var(--border-hairline)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
}
