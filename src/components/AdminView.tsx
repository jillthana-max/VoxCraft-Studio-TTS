import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { ttsCostPer100CharsThb, type CreditPack, type PricingTable } from '../shared/pricing';
import { ALL_NATURAL_VOICE_TAGS, type NaturalVoiceTag } from '../shared/pauseTags';
import { accountDisplayName, minPasswordLength } from '../shared/loginAccount';
import type { ClientRole } from '../shared/types';
import { authFetch } from '../utils/firebase';
import { formatCredits } from '../utils/creditFormat';
import type { LedgerRow, PaymentInfo } from '../utils/creditsApi';

type AdminTab = 'logins' | 'slips' | 'pricing' | 'packs' | 'users' | 'serviceKeys' | 'summary';

interface AdminServiceKey {
  id: string;
  name: string;
  prefix: string;
  createdAtMs: number;
  lastUsedAtMs: number | null;
  revokedAtMs: number | null;
  dailyCostCapThb: number;
  dayCostThb: number;
  dayCalls: number;
  monthKey: string;
  monthCostThb: number;
  monthCalls: number;
  dayCostPct: number;
  alert80: boolean;
  naturalVoiceTags?: NaturalVoiceTag[];
}

const SERVICE_KEY_VOCAL_TAGS: ReadonlyArray<{ id: NaturalVoiceTag; label: string }> = [
  { id: 'breath', label: 'ลมหายใจ' },
  { id: 'sigh', label: 'ถอนหายใจ' },
  { id: 'laugh', label: 'หัวเราะ' },
  { id: 'gasp', label: 'ตกใจ' },
];

function toggleServiceVocalTag(list: NaturalVoiceTag[], tag: NaturalVoiceTag): NaturalVoiceTag[] {
  const next = list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag];
  return ALL_NATURAL_VOICE_TAGS.filter((t) => next.includes(t));
}

interface AdminSlip {
  id: string;
  uid: string;
  email: string;
  packId: string;
  packThb: number;
  packCredits: number;
  status: 'pending' | 'approved' | 'rejected';
  qrReadable: boolean;
  createdAt: string;
  creditsGranted: number | null;
  transferredThb: number | null;
  rejectReason: string | null;
}

interface DayRow {
  day: string;
  chargedCredits: number;
  costThb: number;
  paidCostThb: number;
  botCostThb?: number;
  botCalls?: number;
  calls: number;
  topupThb: number;
  topupCredits: number;
}

const card = 'rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4';
const input =
  'h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';
const btn =
  'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45';
const btnPrimary = `${btn} bg-[var(--accent)] text-[var(--accent-ink)]`;
const btnGhost = `${btn} border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]`;

async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const resp = await authFetch(`/api/admin${path}`, {
    ...init,
    headers: init?.json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data as T;
}

const fmtDate = (v: string) => new Date(v).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });

function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p role="status" className={`text-xs ${msg.ok ? 'text-[var(--accent)]' : 'text-[var(--status-danger)]'}`}>
      {msg.text}
    </p>
  );
}

// ---------------------------------------------------------------- slips

function SlipCard({ slip, onDone }: { slip: AdminSlip; onDone: () => void }) {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [thb, setThb] = useState(String(slip.packThb));
  const [credits, setCredits] = useState(String(slip.packCredits));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setZoomed(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  useEffect(() => {
    let url: string | null = null;
    authFetch(`/api/admin/slips/${encodeURIComponent(slip.id)}/image`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b) {
          url = URL.createObjectURL(b);
          setImgUrl(url);
        }
      })
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [slip.id]);

  const mismatch = Number(thb) !== slip.packThb;
  const act = async (kind: 'approve' | 'reject') => {
    setBusy(true);
    setMsg(null);
    try {
      if (kind === 'approve') {
        await api(`/slips/${encodeURIComponent(slip.id)}/approve`, {
          method: 'POST',
          json: { transferredThb: Number(thb), credits: Number(credits) },
        });
      } else {
        await api(`/slips/${encodeURIComponent(slip.id)}/reject`, { method: 'POST', json: { reason } });
      }
      onDone();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ไม่สำเร็จ' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} grid gap-4 md:grid-cols-[220px_1fr]`}>
      {zoomed && imgUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="รูปสลิป"
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <img src={imgUrl} alt="สลิป" className="max-h-full max-w-full rounded-md object-contain" />
          <button
            type="button"
            onClick={() => setZoomed(false)}
            className="absolute right-4 top-4 rounded-md bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-semibold text-[var(--text-primary)]"
          >
            ปิด
          </button>
        </div>
      )}
      <div>
        {imgUrl ? (
          <button type="button" onClick={() => setZoomed(true)} className="block w-full cursor-zoom-in" title="กดเพื่อดูรูปใหญ่">
            <img src={imgUrl} alt="สลิป" className="max-h-80 w-full rounded-md border border-[var(--border-hairline)] object-contain" />
          </button>
        ) : (
          <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-[var(--border-hairline)] text-xs text-[var(--text-muted)]">
            กำลังโหลดรูป…
          </div>
        )}
      </div>
      <div className="space-y-3 text-sm">
        <div>
          <div className="font-semibold text-[var(--text-primary)]">{slip.email}</div>
          <div className="text-xs text-[var(--text-muted)]">
            {fmtDate(slip.createdAt)} · แพ็ก ฿{slip.packThb.toLocaleString('en-US')} → {formatCredits(slip.packCredits)}
          </div>
          {!slip.qrReadable && (
            <div className="mt-1 inline-flex items-center gap-1 rounded bg-[var(--bg-surface-alt)] px-2 py-0.5 text-xs text-[var(--status-danger)]">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" /> อ่าน QR ไม่ได้ — ตรวจสลิปซ้ำด้วยตาเอง
            </div>
          )}
        </div>
        {slip.status === 'pending' ? (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-[var(--text-secondary)]">
                ยอดที่โอนจริง (บาท)
                <input className={`${input} mt-1 block w-32`} inputMode="decimal" value={thb} onChange={(e) => setThb(e.target.value)} />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                เครดิตที่ให้
                <input className={`${input} mt-1 block w-36`} inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value)} />
              </label>
              <button type="button" disabled={busy} onClick={() => act('approve')} className={btnPrimary}>
                <Check className="h-3.5 w-3.5" aria-hidden="true" /> อนุมัติ
              </button>
            </div>
            {mismatch && (
              <p className="text-xs text-[var(--status-danger)]">ยอดโอนไม่ตรงราคาแพ็ก (฿{slip.packThb}) — ตรวจเครดิตที่จะให้อีกครั้ง</p>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <input className={`${input} w-64`} placeholder="เหตุผลที่ปฏิเสธ" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => act('reject')} className={btnGhost}>
                <X className="h-3.5 w-3.5" aria-hidden="true" /> ปฏิเสธ
              </button>
            </div>
          </>
        ) : (
          <div className="text-xs text-[var(--text-secondary)]">
            {slip.status === 'approved'
              ? `อนุมัติแล้ว: โอน ฿${slip.transferredThb ?? '-'} ให้ ${formatCredits(slip.creditsGranted ?? 0)}`
              : `ปฏิเสธ: ${slip.rejectReason ?? ''}`}
          </div>
        )}
        <Notice msg={msg} />
      </div>
    </div>
  );
}

function SlipsTab() {
  const [status, setStatus] = useState<AdminSlip['status']>('pending');
  const [slips, setSlips] = useState<AdminSlip[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setSlips((await api<{ slips: AdminSlip[] }>(`/slips?status=${status}`)).slips);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดไม่สำเร็จ');
    }
  }, [status]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {(['pending', 'approved', 'rejected'] as const).map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)} className={status === s ? btnPrimary : btnGhost}>
            {s === 'pending' ? 'รอตรวจ' : s === 'approved' ? 'อนุมัติแล้ว' : 'ปฏิเสธแล้ว'}
          </button>
        ))}
        <button type="button" onClick={() => void load()} className={btnGhost} aria-label="รีเฟรช">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {error && <Notice msg={{ ok: false, text: error }} />}
      {slips.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">ไม่มีสลิป</p>
      ) : (
        slips.map((s) => <SlipCard key={s.id} slip={s} onDone={() => void load()} />)
      )}
    </div>
  );
}

// ---------------------------------------------------------------- pricing

/** "40 เครดิต (฿0.40)" — credits are not baht, so show both. */
function CreditUnit({ value }: { value: number }) {
  return (
    <span className="w-28 shrink-0 text-xs text-[var(--text-muted)]">
      เครดิต{Number.isFinite(value) ? ` (฿${(value / 100).toFixed(2)})` : ''}
    </span>
  );
}

function PricingTab() {
  const [table, setTable] = useState<PricingTable | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    api<{ pricing: PricingTable }>('/pricing')
      .then((r) => setTable(r.pricing))
      .catch((err) => setMsg({ ok: false, text: String(err.message) }));
  }, []);
  if (!table) return <Notice msg={msg} />;

  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
  const field = (
    label: string,
    key: Exclude<keyof PricingTable, 'ttsPer100Chars'>,
    unit: 'credits' | string,
    hint?: string,
  ) => (
    <label key={key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-[var(--text-secondary)]">
        {label}
        {hint && <span className="block text-xs text-[var(--text-muted)]">{hint}</span>}
      </span>
      <span className="flex items-center gap-2">
        <input
          className={`${input} w-28 text-right`}
          value={Number.isNaN(table[key]) ? '' : String(table[key])}
          onChange={(e) => setTable({ ...table, [key]: num(e.target.value) })}
        />
        {unit === 'credits' ? (
          <CreditUnit value={table[key]} />
        ) : (
          <span className="w-28 shrink-0 text-xs text-[var(--text-muted)]">{unit}</span>
        )}
      </span>
    </label>
  );
  const save = async () => {
    setMsg(null);
    try {
      const r = await api<{ pricing: PricingTable }>('/pricing', { method: 'PUT', json: table });
      setTable(r.pricing);
      setMsg({ ok: true, text: 'บันทึกราคาแล้ว (มีผลภายใน 1 นาที)' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    }
  };

  return (
    <div className={`${card} max-w-2xl space-y-2`}>
      <p className="rounded-md bg-[var(--bg-surface-alt)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        ราคาทั้งหมดเป็น <b>เครดิต</b> (100 เครดิต = ฿1) · ต้นทุน Google แสดงเป็นบาท
      </p>
      <h3 className="pt-2 text-sm font-semibold text-[var(--text-primary)]">สร้างเสียง (เครดิตต่อ 100 ตัวอักษร)</h3>
      {Object.entries(table.ttsPer100Chars).map(([model, price]) => {
        const costThb = ttsCostPer100CharsThb(model);
        return (
          <label key={model} className="flex items-center justify-between gap-3 py-1.5 text-sm">
            <span className="text-[var(--text-secondary)]">
              <span className="font-mono-num">{model}</span>
              <span className="block text-xs text-[var(--text-muted)]">
                ต้นทุน Google ≈ ฿{costThb.toFixed(4)} · ตัวคูณที่ได้ ≈ ×{(price / 100 / costThb).toFixed(1)}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <input
                className={`${input} w-28 text-right`}
                value={Number.isNaN(price) ? '' : String(price)}
                onChange={(e) => setTable({ ...table, ttsPer100Chars: { ...table.ttsPer100Chars, [model]: num(e.target.value) } })}
              />
              <CreditUnit value={price} />
            </span>
          </label>
        );
      })}
      <h3 className="pt-3 text-sm font-semibold text-[var(--text-primary)]">ฟีเจอร์อื่น</h3>
      {field('ตัวกำกับบท (ต่อ 100 ตัวอักษร)', 'directPer100Chars', 'credits')}
      {field('ถอดเสียง (ต่อนาที)', 'transcribePerMinute', 'credits')}
      {field('โคลนเสียง (ต่อครั้ง)', 'clone', 'credits')}
      {field('ออกแบบเสียง (ต่อครั้ง)', 'design', 'credits')}
      <h3 className="pt-3 text-sm font-semibold text-[var(--text-primary)]">ขีดจำกัด</h3>
      {field('หักขั้นต่ำต่อครั้ง', 'minCharge', 'credits')}
      {field('ข้อความสูงสุดต่อครั้ง', 'maxChars', 'ตัวอักษร')}
      {field('ถอดเสียงสูงสุด', 'maxTranscribeSec', 'วินาที')}
      {field('ตัวคูณเป้าหมาย', 'multiplier', 'เท่า', 'ใช้แสดงผลเทียบในหน้าสรุป')}
      <div className="flex items-center gap-3 pt-2">
        <button type="button" onClick={save} className={btnPrimary}>
          บันทึกราคา
        </button>
        <Notice msg={msg} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- packs + payment info

function PacksTab() {
  const [packs, setPacks] = useState<CreditPack[] | null>(null);
  const [pay, setPay] = useState<PaymentInfo | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    Promise.all([api<{ packs: CreditPack[] }>('/packs'), api<{ paymentInfo: PaymentInfo }>('/payment-info')])
      .then(([a, b]) => {
        setPacks(a.packs);
        setPay(b.paymentInfo);
      })
      .catch((err) => setMsg({ ok: false, text: String(err.message) }));
  }, []);
  if (!packs || !pay) return <Notice msg={msg} />;

  const setPack = (i: number, patch: Partial<CreditPack>) => setPacks(packs.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const save = async (kind: 'packs' | 'pay') => {
    setMsg(null);
    try {
      if (kind === 'packs') setPacks((await api<{ packs: CreditPack[] }>('/packs', { method: 'PUT', json: { packs } })).packs);
      else setPay((await api<{ paymentInfo: PaymentInfo }>('/payment-info', { method: 'PUT', json: pay })).paymentInfo);
      setMsg({ ok: true, text: 'บันทึกแล้ว' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    }
  };
  const payFields: Array<[keyof PaymentInfo, string]> = [
    ['bankName', 'ธนาคาร'],
    ['accountName', 'ชื่อบัญชี'],
    ['accountNumber', 'เลขบัญชี'],
    ['promptPayId', 'พร้อมเพย์'],
    ['note', 'หมายเหตุถึงผู้ใช้'],
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={`${card} space-y-2`}>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">แพ็กเติมเงิน</h3>
        {packs.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input className={`${input} w-24`} value={p.id} onChange={(e) => setPack(i, { id: e.target.value })} aria-label="รหัสแพ็ก" />
            <span className="text-xs text-[var(--text-muted)]">฿</span>
            <input className={`${input} w-24 text-right`} value={p.thb} onChange={(e) => setPack(i, { thb: Number(e.target.value) })} aria-label="ราคา (บาท)" />
            <span className="text-xs text-[var(--text-muted)]">→</span>
            <input className={`${input} w-32 text-right`} value={p.credits} onChange={(e) => setPack(i, { credits: Number(e.target.value) })} aria-label="เครดิต" />
            <button type="button" className={btnGhost} onClick={() => setPacks(packs.filter((_, k) => k !== i))} aria-label="ลบแพ็ก">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
        <div className="flex gap-2 pt-2">
          <button type="button" className={btnGhost} disabled={packs.length >= 8} onClick={() => setPacks([...packs, { id: `p${Date.now() % 100000}`, thb: 100, credits: 10000 }])}>
            เพิ่มแพ็ก
          </button>
          <button type="button" className={btnPrimary} onClick={() => save('packs')}>
            บันทึกแพ็ก
          </button>
        </div>
      </div>
      <div className={`${card} space-y-2`}>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">บัญชีรับเงิน (แสดงในหน้าเติมเครดิต)</h3>
        {payFields.map(([k, label]) => (
          <label key={k} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-[var(--text-secondary)]">{label}</span>
            <input className={`${input} w-64`} maxLength={120} value={pay[k]} onChange={(e) => setPay({ ...pay, [k]: e.target.value })} />
          </label>
        ))}
        <button type="button" className={btnPrimary} onClick={() => save('pay')}>
          บันทึกบัญชีรับเงิน
        </button>
      </div>
      <div className="lg:col-span-2">
        <Notice msg={msg} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- users

function UsersTab() {
  const [email, setEmail] = useState('');
  const [user, setUser] = useState<{ uid: string; email: string; role: string | null; balance: number } | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadLedger = async (uid: string) => {
    const r = await api<{ balance: number; ledger: LedgerRow[] }>(`/users/${encodeURIComponent(uid)}/ledger`);
    setLedger(r.ledger);
    setUser((u) => (u ? { ...u, balance: r.balance } : u));
  };
  const find = async () => {
    setMsg(null);
    setUser(null);
    setLedger([]);
    try {
      const u = await api<{ uid: string; email: string; role: string | null; balance: number }>(`/users?email=${encodeURIComponent(email.trim())}`);
      setUser(u);
      await loadLedger(u.uid);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ไม่พบผู้ใช้' });
    }
  };
  const adjust = async () => {
    if (!user) return;
    setMsg(null);
    try {
      await api(`/users/${encodeURIComponent(user.uid)}/adjust`, { method: 'POST', json: { amount: Number(amount), reason } });
      setAmount('');
      setReason('');
      await loadLedger(user.uid);
      setMsg({ ok: true, text: 'ปรับยอดแล้ว' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ปรับยอดไม่สำเร็จ' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} w-72`} type="text" autoCapitalize="none" autoCorrect="off" placeholder="อีเมล หรือชื่อผู้ใช้" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="button" className={btnPrimary} onClick={find} disabled={!email.trim()}>
          ค้นหา
        </button>
      </div>
      <Notice msg={msg} />
      {user && (
        <div className={`${card} space-y-3`}>
          <div className="text-sm">
            <span className="font-semibold text-[var(--text-primary)]">{accountDisplayName(user.email)}</span>
            <span className="ml-2 text-xs text-[var(--text-muted)]">บทบาท: {user.role ?? 'ยังไม่อนุญาต'}</span>
            <div className="font-mono-num text-lg font-bold text-[var(--text-primary)]">{formatCredits(user.balance)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${input} w-32 text-right`} placeholder="+/- เครดิต" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <input className={`${input} w-72`} placeholder="เหตุผล (จำเป็น)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button type="button" className={btnPrimary} onClick={adjust} disabled={!amount || reason.trim().length < 3}>
              ปรับยอด
            </button>
          </div>
          <ul className="divide-y divide-[var(--border-hairline)] text-sm">
            {ledger.map((e) => (
              <li key={e.id} className="flex justify-between gap-3 py-1.5">
                <span className="text-[var(--text-secondary)]">
                  {e.type} · {fmtDate(e.at)}
                  {e.reason ? ` · ${e.reason}` : ''}
                </span>
                <span className="font-mono-num text-[var(--text-primary)]">
                  {e.amount > 0 ? '+' : ''}
                  {e.amount.toLocaleString('en-US')} → {formatCredits(e.balanceAfter)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- summary

function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

function SummaryTab({ target }: { target: number }) {
  const thisMonth = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<{ days: DayRow[]; totals: DayRow & { effectiveMultiplier: number | null } } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const { from, to } = monthRange(month);
    api<typeof data>(`/summary?from=${from}&to=${to}`)
      .then(setData)
      .catch((err) => setMsg({ ok: false, text: String(err.message) }));
  }, [month]);

  const t = data?.totals;
  return (
    <div className="space-y-4">
      <input type="month" className={input} value={month} onChange={(e) => setMonth(e.target.value)} />
      <Notice msg={msg} />
      {t && (
        <div className="grid gap-3 sm:grid-cols-4">
          {[
            ['รายได้ (เติมเงิน)', `฿${t.topupThb.toLocaleString('en-US')}`, null],
            ['เครดิตที่ใช้ไป', formatCredits(t.chargedCredits), null],
            [
              'ต้นทุน Gemini ทั้งหมด',
              `฿${t.costThb.toFixed(2)}`,
              `บอท/เจ้าของ (ไม่คิดเครดิต) ฿${Math.max(0, t.costThb - t.paidCostThb).toFixed(2)} · บอท ฿${(t.botCostThb || 0).toFixed(2)} (${t.botCalls || 0} ครั้ง)`,
            ],
            [
              `ตัวคูณจริง (เป้า ×${target})`,
              t.effectiveMultiplier === null ? '—' : `×${t.effectiveMultiplier.toFixed(2)}`,
              null,
            ],
          ].map(([label, value, sub]) => (
            <div key={label} className={card}>
              <div className="text-xs text-[var(--text-muted)]">{label}</div>
              <div className="font-mono-num text-lg font-bold text-[var(--text-primary)]">{value}</div>
              {sub && <div className="mt-1 text-[11px] text-[var(--text-muted)]">{sub}</div>}
            </div>
          ))}
        </div>
      )}
      {data && data.days.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-[var(--text-muted)]">
            <tr>
              <th className="py-1">วัน</th>
              <th className="py-1 text-right">เติมเงิน ฿</th>
              <th className="py-1 text-right">เครดิตที่ใช้</th>
              <th className="py-1 text-right">ต้นทุน ฿ (รวม / เก็บเงิน / บอท)</th>
              <th className="py-1 text-right">ครั้ง</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)] font-mono-num">
            {data.days.map((d) => (
              <tr key={d.day}>
                <td className="py-1">{d.day}</td>
                <td className="py-1 text-right">{(d.topupThb || 0).toLocaleString('en-US')}</td>
                <td className="py-1 text-right">{(d.chargedCredits || 0).toLocaleString('en-US')}</td>
                <td className="py-1 text-right">
                  {(d.costThb || 0).toFixed(2)} / {(d.paidCostThb || 0).toFixed(2)} / {(d.botCostThb || 0).toFixed(2)}
                </td>
                <td className="py-1 text-right">{d.calls || 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- username/password accounts

interface LoginAccountRow {
  username: string;
  uid: string;
  role: ClientRole;
  createdAtMs: number;
}

const ROLE_LABELS: Record<ClientRole, string> = {
  user: 'ผู้ใช้ทั่วไป — ใช้เครดิต (เหมาะกับ tester)',
  trusted: 'ใช้ฟรีไม่จำกัด — ไม่เห็นหน้าแอดมิน',
  owner: 'แอดมิน — ใช้ฟรีและเห็นหน้าแอดมิน',
};

/** 14 characters without look-alikes (0/O, 1/l/I), easy to read out over the phone. */
function randomPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < 14) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      if (b < limit && out.length < 14) out += chars[b % chars.length];
    }
  }
  return out;
}

function LoginAccountsTab() {
  const [accounts, setAccounts] = useState<LoginAccountRow[] | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<ClientRole>('user');
  const [startCredits, setStartCredits] = useState('5000');
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const [copiedLogin, setCopiedLogin] = useState(false);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setAccounts((await api<{ accounts: LoginAccountRow[] }>('/login-accounts')).accounts);
  }, []);
  useEffect(() => {
    load().catch((err) => setMsg({ ok: false, text: String((err as Error).message) }));
  }, [load]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await work() });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ไม่สำเร็จ' });
    } finally {
      setBusy(false);
      await load().catch(() => undefined);
    }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { account } = await api<{ account: LoginAccountRow }>('/login-accounts', {
        method: 'POST',
        json: { username, password, role },
      });
      setCreated({ username: account.username, password });
      setCopiedLogin(false);
      setUsername('');
      setPassword('');
      const credits = Number(startCredits);
      if (role === 'user' && credits > 0) {
        try {
          await api(`/users/${encodeURIComponent(account.uid)}/adjust`, {
            method: 'POST',
            json: { amount: credits, reason: 'เครดิตเริ่มต้นบัญชีทดลอง' },
          });
        } catch (err) {
          throw new Error(`สร้างบัญชี ${account.username} แล้ว แต่เติมเครดิตไม่สำเร็จ: ${(err as Error).message}`);
        }
      }
      return `สร้างบัญชี ${account.username} แล้ว เข้าใช้ได้ทันที`;
    });
  };

  const saveNewPassword = (name: string) =>
    void run(async () => {
      await api(`/login-accounts/${encodeURIComponent(name)}/password`, { method: 'PUT', json: { password: newPassword } });
      setResetFor(null);
      setNewPassword('');
      return `เปลี่ยนรหัสผ่านของ ${name} แล้ว`;
    });

  const remove = (name: string) => {
    if (!window.confirm(`ลบบัญชี ${name} พร้อมประวัติเสียงและเครดิตทั้งหมดของบัญชีนี้? กู้คืนไม่ได้`)) return;
    void run(async () => {
      await api(`/login-accounts/${encodeURIComponent(name)}`, { method: 'DELETE' });
      return `ลบบัญชี ${name} แล้ว`;
    });
  };

  const field = `${input} mt-1 h-11 w-full text-base`;
  return (
    <div className="max-w-2xl space-y-4">
      <form onSubmit={create} className={`${card} space-y-3`} autoComplete="off">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">สร้างบัญชีใหม่</h2>
        <label className="block text-xs text-[var(--text-secondary)]">
          ชื่อผู้ใช้ (a–z, 0–9 เช่น tester)
          <input className={field} autoCapitalize="none" autoCorrect="off" autoComplete="off" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="block text-xs text-[var(--text-secondary)]">
          สิทธิ์
          <select className={field} value={role} onChange={(e) => setRole(e.target.value as ClientRole)}>
            {(Object.keys(ROLE_LABELS) as ClientRole[]).map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-[var(--text-secondary)]">
          รหัสผ่าน (อย่างน้อย {minPasswordLength(role)} ตัว)
          <input className={`${field} font-mono`} autoCapitalize="none" autoCorrect="off" autoComplete="off" required minLength={minPasswordLength(role)} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {role === 'user' && (
          <label className="block text-xs text-[var(--text-secondary)]">
            เครดิตเริ่มต้น (100 เครดิต = ฿1)
            <input className={field} type="number" min={0} step={100} inputMode="numeric" value={startCredits} onChange={(e) => setStartCredits(e.target.value)} />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={btnPrimary}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> สร้างบัญชี
          </button>
          <button type="button" onClick={() => setPassword(randomPassword())} className={btnGhost}>
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> สุ่มรหัสผ่าน
          </button>
        </div>
      </form>

      {created && (
        <div className="space-y-2 rounded-lg border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-4">
          <p className="text-xs font-semibold text-[var(--text-primary)]">จดหรือคัดลอกไว้ตอนนี้ (แสดงครั้งเดียว)</p>
          <p className="font-mono text-sm break-all text-[var(--text-primary)]">
            {created.username}
            <br />
            {created.password}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={btnPrimary}
              onClick={() =>
                void navigator.clipboard
                  .writeText(`ชื่อผู้ใช้: ${created.username}\nรหัสผ่าน: ${created.password}\n${window.location.origin}`)
                  .then(() => setCopiedLogin(true), () => setMsg({ ok: false, text: 'คัดลอกไม่ได้ กรุณาจดเอง' }))
              }
            >
              {copiedLogin ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              {copiedLogin ? 'คัดลอกแล้ว' : 'คัดลอกพร้อมลิงก์'}
            </button>
            <button type="button" className={btnGhost} onClick={() => setCreated(null)}>
              ปิด
            </button>
          </div>
        </div>
      )}

      <Notice msg={msg} />

      {accounts?.length === 0 && <p className="text-sm text-[var(--text-muted)]">ยังไม่มีบัญชี</p>}
      {accounts?.map((a) => (
        <div key={a.username} className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--text-primary)]">{a.username}</div>
              <div className="text-xs text-[var(--text-muted)]">{ROLE_LABELS[a.role]}</div>
            </div>
            <div className="flex gap-2">
              <button type="button" className={btnGhost} onClick={() => { setResetFor(resetFor === a.username ? null : a.username); setNewPassword(''); }}>
                เปลี่ยนรหัส
              </button>
              <button type="button" disabled={busy} className={btnGhost} aria-label={`ลบบัญชี ${a.username}`} onClick={() => remove(a.username)}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          {resetFor === a.username && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-xs text-[var(--text-secondary)]">
                รหัสผ่านใหม่ (อย่างน้อย {minPasswordLength(a.role)} ตัว)
                <input className={`${field} font-mono`} autoCapitalize="none" autoCorrect="off" autoComplete="off" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </label>
              <button type="button" className={btnGhost} onClick={() => setNewPassword(randomPassword())}>สุ่ม</button>
              <button type="button" disabled={busy || newPassword.length < minPasswordLength(a.role)} className={btnPrimary} onClick={() => saveNewPassword(a.username)}>บันทึก</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- service keys

function ServiceKeysTab() {
  const [keys, setKeys] = useState<AdminServiceKey[]>([]);
  const [name, setName] = useState('');
  const [cap, setCap] = useState('500');
  const [createTags, setCreateTags] = useState<NaturalVoiceTag[]>([...ALL_NATURAL_VOICE_TAGS]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [tagEdits, setTagEdits] = useState<Record<string, NaturalVoiceTag[]>>({});
  const [newSecret, setNewSecret] = useState<{ secret: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ keys: AdminServiceKey[] }>('/service-keys');
      setKeys(r.keys);
      const nextEdits: Record<string, string> = {};
      const nextTagEdits: Record<string, NaturalVoiceTag[]> = {};
      for (const k of r.keys) {
        nextEdits[k.id] = String(k.dailyCostCapThb);
        nextTagEdits[k.id] = k.naturalVoiceTags ? [...k.naturalVoiceTags] : [...ALL_NATURAL_VOICE_TAGS];
      }
      setEdits(nextEdits);
      setTagEdits(nextTagEdits);
    } catch (err) {
      setMsg({ ok: false, text: String((err as Error).message) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setMsg({ ok: false, text: 'กรุณาตั้งชื่อ Service Key' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const created = await api<{ key: AdminServiceKey; secret: string }>('/service-keys', {
        method: 'POST',
        json: { name: name.trim(), dailyCostCapThb: Number(cap), naturalVoiceTags: createTags },
      });
      setNewSecret({ secret: created.secret, name: created.key.name });
      setName('');
      setCap('500');
      setCreateTags([...ALL_NATURAL_VOICE_TAGS]);
      setMsg({ ok: true, text: 'สร้าง Service Key แล้ว กรุณาคัดลอกเก็บไว้ตอนนี้' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: String((err as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const saveKeySettings = async (id: string) => {
    setMsg(null);
    try {
      await api(`/service-keys/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        json: {
          dailyCostCapThb: Number(edits[id]),
          naturalVoiceTags: tagEdits[id] ?? [...ALL_NATURAL_VOICE_TAGS],
        },
      });
      setMsg({ ok: true, text: 'อัปเดตการตั้งค่า Service Key แล้ว' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: String((err as Error).message) });
    }
  };

  const revoke = async (k: AdminServiceKey) => {
    if (!window.confirm(`ยืนยันยกเลิก Service Key "${k.name}" (${k.prefix}…)?`)) return;
    setMsg(null);
    try {
      await api(`/service-keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
      setMsg({ ok: true, text: `ยกเลิก "${k.name}" แล้ว` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: String((err as Error).message) });
    }
  };

  const copySecret = async () => {
    if (!newSecret) return;
    await navigator.clipboard.writeText(newSecret.secret).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      <div className="text-xs text-[var(--text-secondary)]">
        Service Key สำหรับ LINE AutoCut — นับเป็นการใช้งานของเจ้าของ (ไม่หักเครดิต) แต่จำกัดเพดานต้นทุนต่อวัน และต้องส่ง header{' '}
        <code className="font-mono">X-On-Behalf-Of: line:&lt;userId&gt;</code> ทุกคำขอ
      </div>

      {newSecret && (
        <div className="rounded-lg border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <span>คัดลอก Service Key "{newSecret.name}" เก็บไว้ตอนนี้ (แสดงครั้งเดียว)</span>
            <button type="button" onClick={() => setNewSecret(null)} className={btnGhost}>
              ปิด
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 break-all rounded bg-[var(--bg-surface-alt)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]">
              {newSecret.secret}
            </code>
            <button type="button" onClick={() => void copySecret()} className={btnPrimary}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'คัดลอกแล้ว' : 'คัดลอกคีย์'}</span>
            </button>
          </div>
        </div>
      )}

      <form onSubmit={create} className={`${card} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <label className="space-y-1 text-xs text-[var(--text-secondary)]">
            <span>ชื่อ Service Key</span>
            <input
              className={`${input} w-full`}
              placeholder="เช่น LINE AutoCut Prod"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-xs text-[var(--text-secondary)]">
            <span>เพดานต้นทุน/วัน (บาท)</span>
            <input
              type="number"
              min={1}
              step={1}
              className={`${input} w-full font-mono-num`}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy} className={btnPrimary}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>สร้าง Service Key</span>
          </button>
        </div>
        <fieldset className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
          <legend className="text-xs font-medium text-[var(--text-secondary)]">
            เสียงธรรมชาติที่อนุญาต <span className="font-normal text-[var(--text-muted)]">(ค่าเริ่มต้นสำหรับคีย์นี้ — ไม่ติ๊กเลยจะใช้เฉพาะแท็กพัก)</span>
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {SERVICE_KEY_VOCAL_TAGS.map((opt) => (
              <label key={opt.id} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                  checked={createTags.includes(opt.id)}
                  onChange={() => setCreateTags((prev) => toggleServiceVocalTag(prev, opt.id))}
                />
                <span>{opt.label}</span>
                <code className="font-mono text-[10px] text-[var(--text-muted)]">({opt.id})</code>
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      <div className="flex items-center justify-between">
        <Notice msg={msg} />
        <button type="button" onClick={() => void load()} className={btnGhost}>
          <RefreshCw className="h-3.5 w-3.5" /> รีเฟรช
        </button>
      </div>

      {keys.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">ยังไม่มี Service Key</p>
      ) : (
        <div className="space-y-3">
          {keys.map((k) => {
            const revoked = Boolean(k.revokedAtMs);
            const atCap = k.dailyCostCapThb > 0 && k.dayCostThb >= k.dailyCostCapThb;
            const pct = Math.min(100, k.dayCostPct);
            return (
              <div key={k.id} className={`${card} space-y-3`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <KeyRound className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                      <span className={`font-semibold ${revoked ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                        {k.name}
                      </span>
                      <code className="rounded bg-[var(--bg-surface-alt)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-secondary)]">
                        {k.prefix}…
                      </code>
                      {revoked && (
                        <span className="rounded-full bg-[var(--bg-surface-alt)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                          ยกเลิกแล้ว
                        </span>
                      )}
                      {!revoked && atCap && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-danger)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--status-danger)]">
                          <AlertTriangle className="h-3 w-3" /> เต็มเพดานวันนี้ ({k.dayCostPct.toFixed(0)}%)
                        </span>
                      )}
                      {!revoked && !atCap && k.alert80 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-500">
                          <AlertTriangle className="h-3 w-3" /> ถึง 80% ของเพดาน ({k.dayCostPct.toFixed(0)}%)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      สร้าง: {fmtDate(new Date(k.createdAtMs).toISOString())} · ใช้ล่าสุด:{' '}
                      {k.lastUsedAtMs ? fmtDate(new Date(k.lastUsedAtMs).toISOString()) : 'ยังไม่เคยใช้'}
                    </div>
                  </div>
                  {!revoked && (
                    <button
                      type="button"
                      onClick={() => void revoke(k)}
                      className={`${btnGhost} text-[var(--status-danger)]`}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> ยกเลิกคีย์
                    </button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded bg-[var(--bg-surface-alt)] p-2.5">
                    <div className="text-[var(--text-muted)]">ต้นทุนวันนี้ ({k.dayCalls} ครั้ง)</div>
                    <div className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
                      ฿{k.dayCostThb.toFixed(2)} / ฿{k.dailyCostCapThb.toFixed(0)}
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                      <div
                        className={`h-full ${atCap ? 'bg-[var(--status-danger)]' : k.alert80 ? 'bg-amber-500' : 'bg-[var(--accent)]'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <div className="rounded bg-[var(--bg-surface-alt)] p-2.5">
                    <div className="text-[var(--text-muted)]">ต้นทุนเดือนนี้ ({k.monthKey})</div>
                    <div className="font-mono-num text-sm font-bold text-[var(--text-primary)]">
                      ฿{k.monthCostThb.toFixed(2)} ({k.monthCalls} ครั้ง)
                    </div>
                  </div>
                  {!revoked && (
                    <div className="flex items-end gap-2">
                      <label className="flex-1 space-y-1 text-[var(--text-muted)]">
                        <span>แก้เพดาน/วัน (฿)</span>
                        <input
                          type="number"
                          min={1}
                          step={1}
                          className={`${input} w-full font-mono-num`}
                          value={edits[k.id] ?? String(k.dailyCostCapThb)}
                          onChange={(e) => setEdits((prev) => ({ ...prev, [k.id]: e.target.value }))}
                        />
                      </label>
                      <button type="button" onClick={() => void saveKeySettings(k.id)} className={btnPrimary}>
                        บันทึก
                      </button>
                    </div>
                  )}
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                  <div className="mb-1.5 text-[var(--text-muted)]">เสียงธรรมชาติที่อนุญาต</div>
                  {revoked ? (
                    <div className="text-[var(--text-secondary)]">
                      {(() => {
                        const active = k.naturalVoiceTags ?? [...ALL_NATURAL_VOICE_TAGS];
                        if (active.length === 0) return 'เฉพาะแท็กพัก (ไม่มีเสียงธรรมชาติ)';
                        return SERVICE_KEY_VOCAL_TAGS.filter((o) => active.includes(o.id))
                          .map((o) => o.label)
                          .join(', ');
                      })()}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                      {SERVICE_KEY_VOCAL_TAGS.map((opt) => {
                        const current = tagEdits[k.id] ?? k.naturalVoiceTags ?? [...ALL_NATURAL_VOICE_TAGS];
                        return (
                          <label key={opt.id} className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-primary)]">
                            <input
                              type="checkbox"
                              className="h-3.5 w-3.5 accent-[var(--accent)]"
                              checked={current.includes(opt.id)}
                              onChange={() =>
                                setTagEdits((prev) => ({
                                  ...prev,
                                  [k.id]: toggleServiceVocalTag(prev[k.id] ?? current, opt.id),
                                }))
                              }
                            />
                            <span>{opt.label}</span>
                            <code className="font-mono text-[10px] text-[var(--text-muted)]">({opt.id})</code>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- view

export function AdminView({ pricing, canManageLogins }: { pricing: PricingTable | null; canManageLogins: boolean }) {
  const [tab, setTab] = useState<AdminTab>('slips');
  const tabs: Array<[AdminTab, string]> = [
    ['slips', 'สลิป'],
    ['pricing', 'ราคา'],
    ['packs', 'แพ็ก & บัญชีรับเงิน'],
    ['users', 'ผู้ใช้'],
    ...(canManageLogins ? [['logins', 'บัญชีเข้าใช้'] as [AdminTab, string]] : []),
    ['serviceKeys', 'Service Key'],
    ['summary', 'สรุป'],
  ];
  return (
    <section aria-labelledby="admin-heading" className="space-y-6">
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <h1 id="admin-heading" className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
          แอดมิน
        </h1>
        <div className="mt-3 flex flex-wrap gap-2">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} aria-pressed={tab === id} className={tab === id ? btnPrimary : btnGhost}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'slips' && <SlipsTab />}
      {tab === 'pricing' && <PricingTab />}
      {tab === 'packs' && <PacksTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'logins' && canManageLogins && <LoginAccountsTab />}
      {tab === 'serviceKeys' && <ServiceKeysTab />}
      {tab === 'summary' && <SummaryTab target={pricing?.multiplier ?? 4} />}
    </section>
  );
}
