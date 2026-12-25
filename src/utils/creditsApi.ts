/** Client helpers for credits (spec §5.2–5.5): wallet fetch, slip upload, 402 parsing, labels. */
import type { CreditPack, PricingTable } from '../shared/pricing';
import { authFetch } from './firebase';

export interface LedgerRow {
  id: string;
  type: 'topup' | 'charge' | 'refund_failed_call' | 'admin_adjust';
  amount: number;
  balanceAfter: number;
  at: string;
  feature?: string;
  reason?: string;
}

export interface PaymentInfo {
  bankName: string;
  accountName: string;
  accountNumber: string;
  promptPayId: string;
  note: string;
}

export interface CreditsState {
  balance: number;
  ledger: LedgerRow[];
  packs: CreditPack[];
  pricing: PricingTable;
  paymentInfo: PaymentInfo;
  free: boolean;
}

export interface UserSlip {
  id: string;
  packId: string;
  packThb: number;
  packCredits: number;
  status: 'pending' | 'approved' | 'rejected';
  qrReadable: boolean;
  createdAt: string;
  decidedAt: string | null;
  creditsGranted: number | null;
  rejectReason: string | null;
}

export const MAX_SLIP_BYTES = 8 * 1024 * 1024;
export { CREDITS_CHANGED_EVENT, INSUFFICIENT_CREDITS_EVENT, parseCreditError } from './creditEvents';

export { formatCredits, previewSnippet } from './creditFormat';

export async function fetchCredits(): Promise<CreditsState> {
  const resp = await authFetch('/api/credits');
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Could not load credits.');
  return data as CreditsState;
}

export async function fetchMySlips(): Promise<UserSlip[]> {
  const resp = await authFetch('/api/credits/slips');
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Could not load slips.');
  return data.slips as UserSlip[];
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

export async function submitSlip(packId: string, file: File): Promise<UserSlip> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') throw new Error('รองรับเฉพาะรูป JPG หรือ PNG');
  if (file.size > MAX_SLIP_BYTES) throw new Error('รูปสลิปต้องไม่เกิน 8MB');
  const imageBase64 = await fileToBase64(file);
  const resp = await authFetch('/api/credits/slips', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId, imageBase64, mimeType: file.type }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (data.code === 'SLIP_DUPLICATE') throw new Error('สลิปนี้เคยถูกส่งแล้ว');
    if (data.code === 'TOO_MANY_PENDING') throw new Error('มีสลิปรอตรวจครบ 3 ใบแล้ว รอแอดมินตรวจก่อนนะคะ');
    throw new Error(data.error || 'ส่งสลิปไม่สำเร็จ');
  }
  return data.slip as UserSlip;
}
