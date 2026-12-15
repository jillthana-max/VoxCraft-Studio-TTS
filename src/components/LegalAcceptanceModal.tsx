import { useState } from 'react';
import { Check, FileText, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import type { LegalStatusPayload } from '../shared/legal/versions';
import { authFetch } from '../utils/firebase';

interface LegalAcceptanceModalProps {
  legalStatus: LegalStatusPayload;
  userEmail?: string | null;
  onAccepted: (updated: LegalStatusPayload) => void;
  onOpenDoc: (docId: 'terms' | 'privacy') => void;
  onSignOut: () => void;
}

export function LegalAcceptanceModal({
  legalStatus,
  userEmail,
  onAccepted,
  onOpenDoc,
  onSignOut,
}: LegalAcceptanceModalProps) {
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isUpdate =
    Boolean(legalStatus.accepted.termsVersion) || Boolean(legalStatus.accepted.privacyVersion);

  const handleAccept = async () => {
    if (!checked || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const resp = await authFetch('/api/legal/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'app',
          termsVersion: legalStatus.currentTermsVersion,
          privacyVersion: legalStatus.currentPrivacyVersion,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.legal) {
        setError(data.error || 'ไม่สามารถบันทึกการยอมรับเงื่อนไขได้ กรุณาลองใหม่');
        return;
      }
      onAccepted(data.legal as LegalStatusPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-10 text-[var(--text-primary)]">
      <div className="w-full max-w-lg rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">
                {isUpdate ? 'เงื่อนไขการใช้งานและนโยบายมีการอัปเดต' : 'ยอมรับเงื่อนไขก่อนเริ่มใช้งาน'}
              </h1>
              {legalStatus.isDraft && (
                <span className="rounded border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                  ฉบับร่าง
                </span>
              )}
            </div>
            {userEmail && <p className="font-mono-num text-xs text-[var(--text-muted)]">{userEmail}</p>}
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          กรุณาอ่านและยอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวเวอร์ชันปัจจุบัน (
          <span className="font-mono-num font-semibold text-[var(--text-primary)]">
            {legalStatus.currentTermsVersion}
          </span>
          ) ก่อนเข้าใช้งาน VoxCraft Studio ระบบจะบันทึกเวอร์ชันและเวลาที่ท่านยอมรับไว้เป็นหลักฐาน
        </p>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onOpenDoc('terms')}
            className="flex items-center justify-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
          >
            <FileText className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <span>อ่านเงื่อนไขการใช้งาน</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenDoc('privacy')}
            className="flex items-center justify-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
          >
            <ShieldCheck className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <span>อ่านนโยบายความเป็นส่วนตัว</span>
          </button>
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          <span>
            ข้าพเจ้าได้อ่านและยอมรับ <strong>เงื่อนไขการใช้งาน</strong> และ{' '}
            <strong>นโยบายความเป็นส่วนตัว</strong> (เวอร์ชัน {legalStatus.currentTermsVersion}) รวมถึงรับทราบว่าข้อความและเสียงจะถูกส่งไปประมวลผลผ่าน Google Gemini ในต่างประเทศ และประวัติเสียงจะเก็บไว้ 30 วัน
          </span>
        </label>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--status-danger)] bg-[var(--bg-surface-alt)] px-3.5 py-2.5 text-xs text-[var(--status-danger)]"
          >
            {error}
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
          <button
            type="button"
            onClick={onSignOut}
            disabled={submitting}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-4 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ออกจากระบบ</span>
          </button>
          <button
            type="button"
            id="btn-accept-legal"
            onClick={() => void handleAccept()}
            disabled={!checked || submitting}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{submitting ? 'กำลังบันทึก...' : 'ยอมรับและเข้าใช้งาน'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
