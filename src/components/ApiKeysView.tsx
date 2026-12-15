import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Plus, Trash2, AlertTriangle } from 'lucide-react';
import { authFetch } from '../utils/firebase';
import { formatCredits } from '../utils/creditFormat';
import type { ClientRole } from '../shared/types';

interface PersonalApiKey {
  id: string;
  name: string;
  prefix: string;
  createdAtMs: number;
  lastUsedAtMs: number | null;
  revokedAtMs: number | null;
  dailyCreditLimit: number | null;
  dayCreditsUsed: number;
}

const card = 'rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4';
const input =
  'h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';
const btn =
  'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45';
const btnPrimary = `${btn} bg-[var(--accent)] text-[var(--accent-ink)]`;
const btnGhost = `${btn} border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]`;

const fmtDate = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : 'ยังไม่เคยใช้';

export function ApiKeysView({ role }: { role: ClientRole | null }) {
  const [keys, setKeys] = useState<PersonalApiKey[]>([]);
  const [mcpUrl, setMcpUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [dailyLimit, setDailyLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<{ secret: string; name: string } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await authFetch('/api/keys');
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setKeys(Array.isArray(data.keys) ? data.keys : []);
      setMcpUrl(typeof data.mcpUrl === 'string' ? data.mcpUrl : `${window.location.origin}/mcp`);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'โหลดรายการคีย์ไม่สำเร็จ' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      window.setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 2000);
    } catch {
      setMsg({ ok: false, text: 'คัดลอกไม่สำเร็จ กรุณาเลือกข้อความแล้วคัดลอกด้วยตนเอง' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setMsg({ ok: false, text: 'กรุณาตั้งชื่อ API Key' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const limitVal = dailyLimit.trim() === '' ? null : Number(dailyLimit.trim());
      const resp = await authFetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), dailyCreditLimit: limitVal }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setNewSecret({ secret: data.secret, name: data.key?.name ?? name.trim() });
      setName('');
      setDailyLimit('');
      setMsg({ ok: true, text: 'สร้าง API Key สำเร็จแล้ว กรุณาคัดลอกเก็บไว้ตอนนี้' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'สร้างคีย์ไม่สำเร็จ' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (k: PersonalApiKey) => {
    if (!window.confirm(`ยืนยันยกเลิกคีย์ "${k.name}" (${k.prefix}…)?\nบอทหรือแอปที่ใช้คีย์นี้จะหยุดทำงานทันที`)) return;
    setRevokingId(k.id);
    setMsg(null);
    try {
      const resp = await authFetch(`/api/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setMsg({ ok: true, text: `ยกเลิกคีย์ "${k.name}" แล้ว` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'ยกเลิกคีย์ไม่สำเร็จ' });
    } finally {
      setRevokingId(null);
    }
  };

  const activeCount = keys.filter((k) => !k.revokedAtMs).length;

  return (
    <section aria-labelledby="api-keys-heading" className="mx-auto max-w-4xl space-y-6">
      <div className="border-b border-[var(--border-hairline)] pb-5">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
          <h1 id="api-keys-heading" className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            API Key ส่วนตัว
          </h1>
        </div>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          สร้างคีย์ส่วนตัวเพื่อเชื่อมต่อ OpenBot (MCP) หรือเรียก Bot REST API ในนามบัญชีของคุณ
          {role === 'user'
            ? ' — การใช้งานผ่านคีย์จะหักเครดิตจากกระเป๋าของคุณ ใช้ได้เฉพาะเสียงและประวัติของคุณ'
            : ' — บัญชีของคุณใช้งานฟรี แต่สามารถตั้งวงเงินเครดิตต่อวันต่อคีย์เพื่อกันบอทเรียกซ้ำได้'}
        </p>
      </div>

      {/* Created key one-time reveal banner */}
      {newSecret && (
        <div className="rounded-lg border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <AlertTriangle className="h-4 w-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
              <span>คัดลอก API Key "{newSecret.name}" เก็บไว้ตอนนี้ — ระบบจะแสดงเพียงครั้งเดียว</span>
            </div>
            <button type="button" onClick={() => setNewSecret(null)} className={btnGhost}>
              ปิด
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 break-all rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-alt)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]">
              {newSecret.secret}
            </code>
            <button
              type="button"
              onClick={() => void copyText('secret', newSecret.secret)}
              className={btnPrimary}
            >
              {copiedField === 'secret' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedField === 'secret' ? 'คัดลอกแล้ว' : 'คัดลอกคีย์'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Create key form */}
      <form onSubmit={handleCreate} className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">สร้าง API Key ใหม่</h2>
        <div className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end">
          <label className="space-y-1 text-xs text-[var(--text-secondary)]">
            <span>ชื่อคีย์ (เช่น OpenBot เครื่องหลัก)</span>
            <input
              type="text"
              className={`${input} w-full`}
              placeholder="เช่น OpenBot MacBook"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-xs text-[var(--text-secondary)]">
            <span>วงเงินเครดิตต่อวัน (ไม่บังคับ)</span>
            <input
              type="number"
              min={1}
              step={1}
              className={`${input} w-full font-mono-num`}
              placeholder="ไม่จำกัด"
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy} className={btnPrimary}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{busy ? 'กำลังสร้าง...' : 'สร้างคีย์'}</span>
          </button>
        </div>
        {msg && (
          <p role="status" className={`text-xs ${msg.ok ? 'text-[var(--accent)]' : 'text-[var(--status-danger)]'}`}>
            {msg.text}
          </p>
        )}
      </form>

      {/* Key list */}
      <div className={`${card} space-y-3`}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            คีย์ของคุณ ({activeCount} ใช้งานอยู่ / ทั้งหมด {keys.length})
          </h2>
        </div>
        {loading ? (
          <p className="text-sm text-[var(--text-muted)]">กำลังโหลด...</p>
        ) : keys.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">ยังไม่มี API Key — สร้างคีย์แรกด้านบนเพื่อเริ่มใช้งานกับ OpenBot</p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {keys.map((k) => {
              const revoked = Boolean(k.revokedAtMs);
              return (
                <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-sm font-semibold ${revoked ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                        {k.name}
                      </span>
                      <code className="rounded bg-[var(--bg-surface-alt)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-secondary)]">
                        {k.prefix}…
                      </code>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          revoked
                            ? 'bg-[var(--bg-surface-alt)] text-[var(--text-muted)]'
                            : 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        }`}
                      >
                        {revoked ? 'ยกเลิกแล้ว' : 'ใช้งานอยู่'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-[var(--text-muted)]">
                      <span>สร้างเมื่อ: {fmtDate(k.createdAtMs)}</span>
                      <span>ใช้ล่าสุด: {fmtDate(k.lastUsedAtMs)}</span>
                      <span>
                        วงเงินต่อวัน:{' '}
                        {k.dailyCreditLimit !== null
                          ? `${formatCredits(k.dayCreditsUsed)} / ${formatCredits(k.dailyCreditLimit)} เครดิต`
                          : 'ไม่จำกัด'}
                      </span>
                    </div>
                  </div>
                  {!revoked && (
                    <button
                      type="button"
                      disabled={revokingId === k.id}
                      onClick={() => void handleRevoke(k)}
                      className={`${btnGhost} text-[var(--status-danger)] hover:border-[var(--status-danger)]`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{revokingId === k.id ? 'กำลังยกเลิก...' : 'ยกเลิกคีย์'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* OpenBot setup instructions */}
      <div className={`${card} space-y-2.5`}>
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">วิธีใช้งานกับ OpenBot (MCP)</h2>
        <p className="text-xs text-[var(--text-secondary)]">
          นำค่าด้านล่างไปตั้งค่าใน OpenBot (Streamable HTTP MCP) หรือส่งในคำขอ REST ไปที่ <code className="font-mono">/api/bot/speak</code>
        </p>
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 shrink-0 text-[var(--text-muted)]">MCP URL</span>
            <code className="flex-1 break-all rounded bg-[var(--bg-surface-alt)] px-2.5 py-1.5 font-mono text-[var(--text-primary)]">
              {mcpUrl || `${window.location.origin}/mcp`}
            </code>
            <button
              type="button"
              onClick={() => void copyText('mcpUrl', mcpUrl || `${window.location.origin}/mcp`)}
              className={btnGhost}
            >
              {copiedField === 'mcpUrl' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedField === 'mcpUrl' ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 shrink-0 text-[var(--text-muted)]">Header</span>
            <code className="flex-1 break-all rounded bg-[var(--bg-surface-alt)] px-2.5 py-1.5 font-mono text-[var(--text-primary)]">
              Authorization: Bearer vxk_... &nbsp;(หรือ X-Api-Key: vxk_...)
            </code>
          </div>
        </div>
      </div>
    </section>
  );
}
