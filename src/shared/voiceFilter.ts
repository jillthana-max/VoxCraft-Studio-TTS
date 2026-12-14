import type { VoiceContext, VoiceEntry, VoiceFilterState, VoicePitch } from './types.ts';

export const DEFAULT_VOICE_FILTERS: VoiceFilterState = {
  gender: 'all',
  languageCode: 'all',
  pitch: 'all',
  context: 'all',
  search: '',
  onlyCustom: false,
  onlyFavorites: false,
};

export function normalizeVoiceRefKey(voiceRef: string): string {
  return voiceRef.trim().toLowerCase();
}

export function isVoiceFavorited(favoriteRefs: Set<string>, voiceRef: string): boolean {
  const key = normalizeVoiceRefKey(voiceRef);
  return key.length > 0 && favoriteRefs.has(key);
}

export function toggleFavoriteVoiceList(
  favorites: VoiceEntry[],
  voice: VoiceEntry,
): VoiceEntry[] {
  const targetKey = normalizeVoiceRefKey(voice.voiceRef);
  if (!targetKey) return favorites;
  const exists = favorites.some((v) => normalizeVoiceRefKey(v.voiceRef) === targetKey);
  if (exists) {
    return favorites.filter((v) => normalizeVoiceRefKey(v.voiceRef) !== targetKey);
  }
  return [voice, ...favorites];
}

export function appendNewCatalogVoices(
  existingExtended: VoiceEntry[],
  incoming: VoiceEntry[],
  alreadyDisplayedRefs?: Set<string>,
): { merged: VoiceEntry[]; addedRefs: string[] } {
  const seen = new Set<string>();
  const merged: VoiceEntry[] = [];
  const addedRefs: string[] = [];

  for (const v of existingExtended) {
    const key = normalizeVoiceRefKey(v.voiceRef);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(v);
  }

  for (const v of incoming) {
    const key = normalizeVoiceRefKey(v.voiceRef);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(v);
    if (!alreadyDisplayedRefs || !alreadyDisplayedRefs.has(key)) {
      addedRefs.push(key);
    }
  }

  return { merged, addedRefs };
}

export function normalizePitch(raw: unknown): VoicePitch | undefined {
  const s = String(raw ?? '').toLowerCase().trim();
  if (s.includes('low') || s.includes('deep')) return 'low';
  if (s.includes('high') || s.includes('bright')) return 'high';
  if (s.includes('med') || s.includes('mid') || s.includes('neutral')) return 'medium';
  return undefined;
}

export function normalizeGender(raw: unknown): 'female' | 'male' | 'neutral' {
  const s = String(raw ?? '').toLowerCase().trim();
  if (s === 'female' || s === 'f' || s.includes('woman')) return 'female';
  if (s === 'male' || s === 'm' || s.includes('man')) return 'male';
  return 'neutral';
}

const KNOWN_CONTEXTS: VoiceContext[] = [
  'Conversational',
  'Podcast',
  'Audiobook',
  'News',
  'Commercial',
  'Education',
  'Gaming',
  'Meditation',
];

export function normalizeContexts(raw: unknown): VoiceContext[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: VoiceContext[] = [];
  for (const item of arr) {
    const lower = String(item ?? '').toLowerCase();
    for (const ctx of KNOWN_CONTEXTS) {
      if (lower.includes(ctx.toLowerCase()) && !out.includes(ctx)) {
        out.push(ctx);
      }
    }
    if (lower.includes('narrat') || lower.includes('story') || lower.includes('content & media')) {
      if (!out.includes('Audiobook')) out.push('Audiobook');
    }
    if (lower.includes('podcast') || lower.includes('voiceover') || lower.includes('host')) {
      if (!out.includes('Podcast')) out.push('Podcast');
    }
    if (lower.includes('edu') || lower.includes('tutor') || lower.includes('teacher') || lower.includes('professor')) {
      if (!out.includes('Education')) out.push('Education');
    }
    if (lower.includes('companion') || lower.includes('peer') || lower.includes('support') || lower.includes('concierge')) {
      if (!out.includes('Conversational')) out.push('Conversational');
    }
    if (lower.includes('ad') || lower.includes('promo') || lower.includes('marketing') || lower.includes('commerce')) {
      if (!out.includes('Commercial')) out.push('Commercial');
    }
    if (lower.includes('calm') || lower.includes('wellness') || lower.includes('coach') || lower.includes('culture')) {
      if (!out.includes('Meditation')) out.push('Meditation');
    }
    if (lower.includes('character') || lower.includes('drama') || lower.includes('entertainment') || lower.includes('theatrical')) {
      if (!out.includes('Gaming')) out.push('Gaming');
    }
  }
  return out;
}

export function filterVoices(
  voices: VoiceEntry[],
  filters: VoiceFilterState,
  favoriteRefs?: Set<string>,
): VoiceEntry[] {
  const q = filters.search.trim().toLowerCase();
  const langPrefix = filters.languageCode.toLowerCase().split('-')[0];

  return voices.filter((v) => {
    const isCustom = v.kind !== 'prebuilt';

    if (filters.onlyCustom && !isCustom) return false;
    if (filters.onlyFavorites && (!favoriteRefs || !isVoiceFavorited(favoriteRefs, v.voiceRef))) {
      return false;
    }

    if (filters.gender !== 'all' && !isCustom && v.gender !== filters.gender) {
      return false;
    }

    if (filters.pitch !== 'all' && !isCustom) {
      if (v.pitch && v.pitch !== filters.pitch) return false;
      if (!v.pitch) return false;
    }

    if (filters.languageCode !== 'all' && !isCustom) {
      const vc = (v.languageCode || 'multilingual').toLowerCase();
      if (
        vc !== 'multilingual' &&
        vc !== filters.languageCode.toLowerCase() &&
        !vc.startsWith(`${langPrefix}-`) &&
        vc !== langPrefix
      ) {
        return false;
      }
    }

    if (filters.context !== 'all' && !isCustom) {
      if (!v.contexts || !v.contexts.includes(filters.context)) {
        return false;
      }
    }

    if (q) {
      const hay = [
        v.name,
        v.voiceRef,
        v.traitEn,
        v.traitTh,
        v.descriptionEn,
        v.descriptionTh,
        v.languageCode ?? '',
        v.accent ?? '',
        ...(v.contexts ?? []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

export function mergeVoiceLists(...lists: VoiceEntry[][]): VoiceEntry[] {
  const seen = new Set<string>();
  const merged: VoiceEntry[] = [];

  for (const list of lists) {
    for (const v of list) {
      const key = normalizeVoiceRefKey(v.voiceRef ?? '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(v);
    }
  }

  return merged;
}

export function countActiveVoiceFilters(filters: VoiceFilterState): number {
  let count = 0;
  if (filters.gender !== 'all') count++;
  if (filters.languageCode !== 'all') count++;
  if (filters.pitch !== 'all') count++;
  if (filters.context !== 'all') count++;
  if (filters.onlyCustom) count++;
  if (filters.onlyFavorites) count++;
  return count;
}
