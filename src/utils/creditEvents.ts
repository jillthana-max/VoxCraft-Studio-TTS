/** Credit events raised by authFetch so any view can react to 402 / balance changes. */
export const INSUFFICIENT_CREDITS_EVENT = 'voxcraft:insufficient-credits';
export const CREDITS_CHANGED_EVENT = 'voxcraft:credits-changed';

export function parseCreditError(
  status: number,
  body: unknown,
): { kind: 'insufficient'; required: number; balance: number } | null {
  if (status !== 402 || !body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; required?: unknown; balance?: unknown };
  if (b.code !== 'INSUFFICIENT_CREDITS' || typeof b.required !== 'number' || typeof b.balance !== 'number') return null;
  return { kind: 'insufficient', required: b.required, balance: b.balance };
}
