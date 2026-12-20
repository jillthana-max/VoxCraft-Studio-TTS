/**
 * Verifies that a voice id really belongs to Google's prebuilt voice catalog (the 2,000+ "extended"
 * voices such as `th-th-storyteller-1` or `achernar`). The Voices API cannot look one up by id
 * (GET /voices/{id} is 404 for prebuilt voices), so we page the catalog for the voice's language,
 * cache it, and match the id exactly. Gender comes from Google's list, never from the client.
 *
 * This keeps the free preview endpoint from becoming an open paid path: only ids that exist in the
 * catalog can trigger synthesis. Custom (cloned/designed) voices never go through here.
 */
export interface CatalogPage {
  voices: Array<{ id: string; gender?: string }>;
  nextPageToken?: string;
}

export interface CatalogVoiceInfo {
  gender: 'male' | 'female' | 'neutral';
}

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const LANG = /^[a-z]{2,3}-[A-Za-z0-9]{2,4}$/;
const MAX_PAGES = 40;
const MAX_LANGUAGES = 200;

export function createCatalogVoiceResolver(opts: {
  fetchPage: (languageCode: string, pageToken: string) => Promise<CatalogPage>;
  ttlMs?: number;
  now?: () => number;
}) {
  const ttlMs = opts.ttlMs ?? 6 * 60 * 60 * 1000;
  const now = opts.now ?? Date.now;
  const lists = new Map<string, { at: number; voices: Map<string, CatalogVoiceInfo> }>();
  const loading = new Map<string, Promise<Map<string, CatalogVoiceInfo>>>();

  async function load(lang: string): Promise<Map<string, CatalogVoiceInfo>> {
    const voices = new Map<string, CatalogVoiceInfo>();
    let token = '';
    for (let i = 0; i < MAX_PAGES; i += 1) {
      const page = await opts.fetchPage(lang, token);
      for (const v of page.voices) {
        if (typeof v.id !== 'string') continue;
        const g = typeof v.gender === 'string' ? v.gender.toLowerCase() : '';
        voices.set(v.id, { gender: g === 'male' || g === 'female' ? g : 'neutral' });
      }
      if (!page.nextPageToken) break;
      token = page.nextPageToken;
    }
    return voices;
  }

  async function listFor(lang: string): Promise<Map<string, CatalogVoiceInfo>> {
    const hit = lists.get(lang);
    if (hit && now() - hit.at < ttlMs) return hit.voices;
    const running = loading.get(lang);
    if (running) return running;
    const work = load(lang)
      .then((voices) => {
        if (lists.size >= MAX_LANGUAGES) lists.clear();
        lists.set(lang, { at: now(), voices });
        return voices;
      })
      .finally(() => loading.delete(lang));
    loading.set(lang, work);
    return work;
  }

  return {
    /** `languageHint` is the voice's language code (e.g. `th-TH`); it only chooses which list to check. */
    async resolve(voiceId: string, languageHint: string): Promise<CatalogVoiceInfo | null> {
      if (!SAFE_ID.test(voiceId) || !LANG.test(languageHint)) return null;
      const voices = await listFor(languageHint);
      return voices.get(voiceId) ?? null;
    },
  };
}
