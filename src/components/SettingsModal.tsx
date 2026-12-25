import { useState } from 'react';
import { AlertTriangle, FileText, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';
import type { LegalStatusPayload } from '../shared/legal/versions';
import type { ClientRole } from '../shared/types';
import { formatCredits } from '../utils/creditFormat';
import { authFetch } from '../utils/firebase';

const CONFIRM_PHRASE = 'ลบบัญชี';

interface SettingsModalProps {
  userEmail?: string | null;
  role?: ClientRole | null;
  creditBalance?: number | null;
  legalStatus?: LegalStatusPayload | null;
  onOpenDoc: (docId: 'terms' | 'privacy') => void;
  onAccountDeleted: () => Promise<void>;
  onClose: () => void;
}

function formatDate(ms: number | null | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function SettingsModal({
  userEmail,
  role,
  creditBalance,
  legalStatus,
  onOpenDoc,
  onAccountDeleted,
  onClose,
}: SettingsModalProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ackChecked, setAckChecked] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canDelete = ackChecked && confirmInput.trim() === CONFIRM_PHRASE && !deleting;

  const handleDeleteAccount = async () => {
    if (!canDelete) return;
    setDeleting(true);
    setError(null);
    try {
      const resp = await authFetch('/api/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data.error || 'ไม่สามารถลบบัญชีได้ กรุณาลองใหม่อีกครั้ง');
        setDeleting(false);
        return;
      }
      await onAccountDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={() => !deleting && onClose()}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3.5">
          <h2 id="settings-modal-title" className="font-display text-base font-bold">
            ตั้งค่าบัญชีและความเป็นส่วนตัว
          </h2>
          <button
            type="button"
            onClick={() => !deleting && onClose()}
            aria-label="ปิด"
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-xs">
          {/* Account Info */}
          <section className="space-y-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-4">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">ข้อมูลบัญชี</h3>
            <div className="grid grid-cols-[110px_1fr] gap-y-1.5 text-[var(--text-secondary)]">
              <span>บัญชี:</span>
              <span className="font-mono-num truncate text-[var(--text-primary)]">{userEmail || '—'}</span>
              <span>บทบาท:</span>
              <span className="font-mono-num text-[var(--text-primary)]">{role || '—'}</span>
              {typeof creditBalance === 'number' && (
                <>
                  <span>เครดิตคงเหลือ:</span>
                  <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                    {formatCredits(creditBalance)}
                  </span>
                </>
              )}
              <span>เงื่อนไขที่ยอมรับ:</span>
              <span className="font-mono-num text-[var(--text-primary)]">
                {legalStatus?.accepted.termsVersion || '—'} ({formatDate(legalStatus?.accepted.termsAcceptedAtMs)})
              </span>
              {legalStatus?.accepted.voiceCloneVersion && (
                <>
                  <span>ยินยอมโคลนเสียง:</span>
                  <span className="font-mono-num text-[var(--text-primary)]">
                    {legalStatus.accepted.voiceCloneVersion} ({formatDate(legalStatus.accepted.voiceCloneAcceptedAtMs)})
                  </span>
                </>
              )}
            </div>
          </section>

          {/* Legal Documents */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">เอกสารกฎหมายและความเป็นส่วนตัว</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onOpenDoc('terms')}
                className="flex items-center justify-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 py-2 font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>เงื่อนไขการใช้งาน</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenDoc('privacy')}
                className="flex items-center justify-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 py-2 font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>นโยบายความเป็นส่วนตัว</span>
              </button>
            </div>
          </section>

          {/* Danger Zone: Delete Account (BL-044) */}
          <section className="space-y-3 rounded-md border border-[var(--status-danger)]/60 bg-[var(--status-danger)]/5 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-danger)]" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-xs font-bold text-[var(--status-danger)]">ลบบัญชีและข้อมูลทั้งหมด</h3>
                <p className="leading-relaxed text-[var(--text-secondary)]">
                  การลบบัญชีจะลบประวัติและไฟล์เสียงที่สร้าง การตั้งค่า เสียงที่โคลน/ออกแบบ รูปสลิปโอนเงิน
                  API key (ถ้ามี) กระเป๋าเครดิต และบัญชีเข้าสู่ระบบของคุณอย่างถาวร
                </p>
              </div>
            </div>

            {!confirmOpen ? (
              <button
                type="button"
                id="btn-open-delete-account"
                onClick={() => setConfirmOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--status-danger)] transition-colors hover:bg-[var(--status-danger)] hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ลบบัญชีและข้อมูลทั้งหมด</span>
              </button>
            ) : (
              <div className="space-y-3 border-t border-[var(--status-danger)]/30 pt-3">
                <div className="rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface)] p-3 space-y-1.5 text-[var(--text-secondary)]">
                  <p className="font-semibold text-[var(--status-danger)]">
                    คำเตือนสำคัญ — ไม่สามารถย้อนกลับได้:
                  </p>
                  <ul className="list-disc space-y-1 pl-4">
                    <li>
                      <strong className="text-[var(--text-primary)]">
                        เครดิตคงเหลือทั้งหมด
                        {typeof creditBalance === 'number' && creditBalance > 0
                          ? ` (${formatCredits(creditBalance)})`
                          : ''}{' '}
                        จะสูญหายทันทีและไม่สามารถขอคืนได้
                      </strong>
                    </li>
                    <li>ประวัติและไฟล์เสียงที่สร้างทั้งหมดจะถูกลบถาวร</li>
                    <li>เสียงที่โคลนจะถูกลบจากระบบทันที แต่ไฟล์เสียงยินยอมและหลักฐานเสียงจะถูกเก็บไว้ 1 ปีตามนโยบายก่อนลบอัตโนมัติ</li>
                    <li>รูปสลิปโอนเงินจะถูกลบ ส่วนรหัสอ้างอิงสลิปแบบแฮชและรายการบัญชีจะถูกเก็บแบบไม่ระบุตัวตนตามหลักฐานทางบัญชี</li>
                  </ul>
                </div>

                <label className="flex cursor-pointer items-start gap-2 text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={ackChecked}
                    onChange={(e) => setAckChecked(e.target.checked)}
                    disabled={deleting}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--status-danger)]"
                  />
                  <span>ข้าพเจ้าเข้าใจว่าข้อมูลและเครดิตคงเหลือทั้งหมดจะสูญหายถาวรและไม่สามารถกู้คืนได้</span>
                </label>

                <div className="space-y-1.5">
                  <label htmlFor="delete-account-confirm-input" className="block text-[var(--text-secondary)]">
                    พิมพ์คำว่า <strong className="text-[var(--text-primary)]">{CONFIRM_PHRASE}</strong> เพื่อยืนยัน:
                  </label>
                  <input
                    id="delete-account-confirm-input"
                    type="text"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    disabled={deleting}
                    placeholder={CONFIRM_PHRASE}
                    autoComplete="off"
                    className="h-9 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
                  />
                </div>

                {error && (
                  <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                    {error}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    id="btn-confirm-delete-account"
                    onClick={() => void handleDeleteAccount()}
                    disabled={!canDelete}
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-[var(--status-danger)] px-4 text-xs font-semibold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {deleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{deleting ? 'กำลังลบบัญชีและข้อมูล...' : 'ยืนยันลบบัญชีและข้อมูลทั้งหมด'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmOpen(false);
                      setAckChecked(false);
                      setConfirmInput('');
                      setError(null);
                    }}
                    disabled={deleting}
                    className="inline-flex h-9 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
