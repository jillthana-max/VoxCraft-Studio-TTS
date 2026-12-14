import type { HistoryRecord, VoiceEntry } from './types.ts';
import { normalizeVoiceRefKey } from './voiceFilter.ts';

/**
 * Produces a strictly valid Firestore document ID matching ^[a-zA-Z0-9_-]{1,128}$.
 */
export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

/**
 * Validates that a remote audio URL strictly points to Firebase Storage / GCS HTTPS endpoints.
 * Blocks javascript:, data:, http:, and arbitrary untrusted origins.
 */
export function isSafeStorageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'firebasestorage.googleapis.com' ||
      parsed.hostname === 'storage.googleapis.com'
    );
  } catch {
    return false;
  }
}

/**
 * Merges local IndexedDB recordings (which carry instant local audioBlob & segment arrays)
 * with cloud Firestore recordings (which carry cross-device audioUrl & storagePath).
 */
export function mergeHistoryRecords(
  localRecords: HistoryRecord[],
  cloudRecords: HistoryRecord[],
): HistoryRecord[] {
  const byId = new Map<string, HistoryRecord>();

  for (const cloud of cloudRecords) {
    byId.set(cloud.id, {
      ...cloud,
      syncedToCloud: true,
    });
  }

  for (const local of localRecords) {
    const existing = byId.get(local.id);
    if (existing) {
      byId.set(local.id, {
        ...existing,
        // Keep local instant blob and richer segment list if present on this device
        audioBlob: local.audioBlob ?? existing.audioBlob,
        segments: local.segments && local.segments.length > 0 ? local.segments : existing.segments,
        syncedToCloud: true,
      });
    } else {
      byId.set(local.id, local);
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Merges two saved voice lists (e.g. cloud + local) deduplicated by normalized voiceRef.
 */
export function mergeSavedVoiceLists(
  primary: VoiceEntry[],
  secondary: VoiceEntry[],
): VoiceEntry[] {
  const seen = new Set<string>();
  const out: VoiceEntry[] = [];
  for (const list of [primary, secondary]) {
    for (const v of list) {
      const key = normalizeVoiceRefKey(v.voiceRef);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(v);
    }
  }
  return out;
}
