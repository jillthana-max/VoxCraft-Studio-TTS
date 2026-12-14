import { useCallback, useEffect, useState } from 'react';
import { Coins, ImagePlus, RefreshCw, Upload } from 'lucide-react';
import {
  fetchMySlips,
  formatCredits,
  submitSlip,
  type CreditsState,
  type UserSlip,
} from '../utils/creditsApi';

interface CreditsViewProps {
  credits: CreditsState | null;
  onReload: () => Promise<void> | void;
}

const LEDGER_LABEL: Record<string, string> = {
  topup: 'เติมเครดิต',
  charge: 'ใช้งาน',
  refund_failed_call: 'คืนเครดิต (สร้างไม่สำเร็จ)',
  admin_adjust: 'แอดมินปรับยอด',
};

const SLIP_STATUS: Record<UserSlip['status'], { label: string; cls: string }> = {
  pending: { label: 'รอตรวจ', cls: 'text-[var(--text-secondary)]' },
  approved: { label: 'อนุมัติแล้ว', cls: 'text-[var(--accent)]' },
  rejected: { label: 'ปฏิเสธ', cls: 'text-[var(--status-danger)]' },
};

const card = 'rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4';
const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '');

export function CreditsView({ credits, onReload }: CreditsViewProps) {
  const [packId, setPackId] = useState<string>('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [slips, setSlips] = useState<UserSlip[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const loadSlips = useCallback(async () => {
    try {
      setSlips(await fetchMySlips());
    } catch {
      /* shown as empty list */
    }
  }, []);

  useEffect(() => {
    void loadSlips();
  }, [loadSlips]);

  useEffect(() => {
    if (!packId && credits?.packs.length) setPackId(credits.packs[0].id);
  }, [credits, packId]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleSubmit = async () => {
    if (!file || !packId) return;
    setBusy(true);
    setMessage(null);
    try {
      await submitSlip(packId, file);
      setFile(null);
      setMessage({ ok: true, text: 'ส่งสลิปแล้ว รอแอดมินตรวจ เครดิตจะเข้าเมื่ออนุมัติ' });
      await loadSlips();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'ส่งสลิปไม่สำเร็จ' });
    } finally {
      setBusy(false);
    }
  };

  const pay = credits?.paymentInfo;
  const hasPayInfo = Boolean(pay && (pay.accountNumber || pay.promptPayId));

  return (
    <section aria-labelledby="credits-heading" className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 id="credits-heading" className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            เติมเครดิต
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            ยอดคงเหลือ{' '}
            <span className="font-mono-num font-semibold text-[var(--text-primary)]">
              {credits ? formatCredits(credits.balance) : '—'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void onReload();
            void loadSlips();
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          รีเฟรช
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div className={card}>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">1. เลือกแพ็ก</h2>
            <div className="grid grid-cols-2 gap-2">
              {(credits?.packs ?? []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPackId(p.id)}
                  aria-pressed={packId === p.id}
                  className={`rounded-md border p-3 text-left transition-colors ${
                    packId === p.id
                      ? 'border-[var(--accent)] bg-[var(--bg-surface-alt)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="font-mono-num text-lg font-bold text-[var(--text-primary)]">฿{p.thb.toLocaleString('en-US')}</div>
                  <div className="text-xs text-[var(--text-secondary)]">{formatCredits(p.credits)}</div>
                </button>
              ))}
            </div>
          </div>

          <div className={card}>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">2. โอนเงินเข้าบัญชีนี้</h2>
            {hasPayInfo && pay ? (
              <dl className="space-y-1 text-sm">
                {pay.bankName && (
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 text-[var(--text-muted)]">ธนาคาร</dt>
                    <dd className="text-[var(--text-primary)]">{pay.bankName}</dd>
                  </div>
                )}
                {pay.accountName && (
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 text-[var(--text-muted)]">ชื่อบัญชี</dt>
                    <dd className="text-[var(--text-primary)]">{pay.accountName}</dd>
                  </div>
                )}
                {pay.accountNumber && (
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 text-[var(--text-muted)]">เลขบัญชี</dt>
                    <dd className="font-mono-num text-[var(--text-primary)]">{pay.accountNumber}</dd>
                  </div>
                )}
                {pay.promptPayId && (
                  <div className="flex gap-2">
                    <dt className="w-28 shrink-0 text-[var(--text-muted)]">พร้อมเพย์</dt>
                    <dd className="font-mono-num text-[var(--text-primary)]">{pay.promptPayId}</dd>
                  </div>
                )}
                {pay.note && <p className="pt-2 text-xs text-[var(--text-secondary)]">{pay.note}</p>}
              </dl>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">ยังไม่มีข้อมูลบัญชีรับเงิน กรุณาติดต่อแอดมิน</p>
            )}
          </div>

          <div className={card}>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">3. อัปโหลดสลิป</h2>
            {/* A visible picker: the bare file input looked like plain text, so "ส่งสลิป" seemed broken */}
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-alt)] px-4 py-5 text-center transition-colors hover:border-[var(--accent)]">
              <ImagePlus className="h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {file ? 'เปลี่ยนรูปสลิป' : 'แตะเพื่อเลือกรูปสลิป'}
              </span>
              <span className="text-xs text-[var(--text-muted)]">{file ? file.name : 'JPG หรือ PNG ไม่เกิน 8MB'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
            </label>
            {previewUrl && <img src={previewUrl} alt="ตัวอย่างสลิป" className="mt-3 max-h-64 rounded-md border border-[var(--border-hairline)]" />}
            <button
              type="button"
              disabled={!file || !packId || busy}
              onClick={handleSubmit}
              className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {busy ? 'กำลังส่ง…' : 'ส่งสลิป'}
            </button>
            {!file && <p className="mt-1.5 text-xs text-[var(--text-muted)]">เลือกรูปสลิปก่อน ปุ่มส่งสลิปจึงจะกดได้</p>}
            {message && (
              <p role="status" className={`mt-2 text-xs ${message.ok ? 'text-[var(--accent)]' : 'text-[var(--status-danger)]'}`}>
                {message.text}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className={card}>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">สลิปของฉัน</h2>
            {slips.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">ยังไม่มีสลิป</p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)] text-sm">
                {slips.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-3 py-2">
                    <div>
                      <div className="text-[var(--text-primary)]">
                        แพ็ก ฿{s.packThb.toLocaleString('en-US')} · {fmtDate(s.createdAt)}
                      </div>
                      {s.status === 'rejected' && s.rejectReason && (
                        <div className="text-xs text-[var(--status-danger)]">เหตุผล: {s.rejectReason}</div>
                      )}
                      {s.status === 'approved' && s.creditsGranted !== null && (
                        <div className="text-xs text-[var(--text-secondary)]">ได้รับ {formatCredits(s.creditsGranted)}</div>
                      )}
                    </div>
                    <span className={`shrink-0 text-xs font-semibold ${SLIP_STATUS[s.status].cls}`}>{SLIP_STATUS[s.status].label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={card}>
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
              <Coins className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              รายการเครดิตล่าสุด
            </h2>
            {(credits?.ledger ?? []).length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">ยังไม่มีรายการ</p>
            ) : (
              <ul className="divide-y divide-[var(--border-hairline)] text-sm">
                {credits!.ledger.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <div className="text-[var(--text-primary)]">{LEDGER_LABEL[e.type] ?? e.type}</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {fmtDate(e.at)}
                        {e.reason ? ` · ${e.reason}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`font-mono-num font-semibold ${e.amount < 0 ? 'text-[var(--text-secondary)]' : 'text-[var(--accent)]'}`}>
                        {e.amount > 0 ? '+' : ''}
                        {formatCredits(e.amount)}
                      </div>
                      <div className="font-mono-num text-xs text-[var(--text-muted)]">คงเหลือ {formatCredits(e.balanceAfter)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
