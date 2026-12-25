import { createEmptyCostLedger, normalizeCostLedger } from '../shared/costUtils';
import { DEFAULT_THEME } from '../shared/theme';
import type { CostLedger, HistoryRecord, StudioPreferences, VoiceEntry } from '../shared/types';

const DB_NAME = 'voxcraft_studio_db';
const DB_VERSION = 1;
const STORE_HISTORY = 'history';
const STORE_PREVIEWS = 'preview_cache';

const LS_PREFS_KEY = 'voxcraft_prefs_v1';
const LS_CUSTOM_VOICES_KEY = 'voxcraft_custom_voices_v1';
const LS_FAVORITE_VOICES_KEY = 'voxcraft_favorite_voices_v1';
const LS_COST_LEDGER_KEY = 'voxcraft_cost_ledger_v1';

export const EMPTY_COST_LEDGER: CostLedger = createEmptyCostLedger();

export const DEFAULT_PREFERENCES: StudioPreferences = {
  theme: DEFAULT_THEME,
  locale: 'th',
  defaultModel: 'gemini-3.8-flash-tts',
  defaultLanguage: 'th',
  defaultVoiceRef: 'Kore',
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const store = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PREVIEWS)) {
        db.createObjectStore(STORE_PREVIEWS, { keyPath: 'cacheKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveHistoryRecord(record: HistoryRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    tx.objectStore(STORE_HISTORY).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listHistoryRecords(): Promise<HistoryRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readonly');
    const req = tx.objectStore(STORE_HISTORY).getAll();
    req.onsuccess = () => {
      const items = (req.result as HistoryRecord[]) || [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteHistoryRecord(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    tx.objectStore(STORE_HISTORY).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllHistory(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    tx.objectStore(STORE_HISTORY).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getCachedPreview(cacheKey: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PREVIEWS, 'readonly');
      const req = tx.objectStore(STORE_PREVIEWS).get(cacheKey);
      req.onsuccess = () => resolve(req.result?.audioBlob ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function setCachedPreview(cacheKey: string, audioBlob: Blob): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
      tx.objectStore(STORE_PREVIEWS).put({ cacheKey, audioBlob, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Cache failure is non-fatal
  }
}

export function loadPreferences(): StudioPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: StudioPreferences): void {
  try {
    localStorage.setItem(LS_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

export function loadCustomVoices(): VoiceEntry[] {
  try {
    const raw = localStorage.getItem(LS_CUSTOM_VOICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomVoices(voices: VoiceEntry[]): void {
  try {
    localStorage.setItem(LS_CUSTOM_VOICES_KEY, JSON.stringify(voices));
  } catch {
    // Ignore quota errors
  }
}

export function loadFavoriteVoices(): VoiceEntry[] {
  try {
    const raw = localStorage.getItem(LS_FAVORITE_VOICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveFavoriteVoices(voices: VoiceEntry[]): void {
  try {
    localStorage.setItem(LS_FAVORITE_VOICES_KEY, JSON.stringify(voices));
  } catch {
    // Ignore quota errors
  }
}

export function loadCostLedger(): CostLedger {
  try {
    const raw = localStorage.getItem(LS_COST_LEDGER_KEY);
    if (!raw) return createEmptyCostLedger();
    const parsed = JSON.parse(raw);
    return normalizeCostLedger(parsed);
  } catch {
    return createEmptyCostLedger();
  }
}

export function saveCostLedger(ledger: CostLedger): void {
  try {
    localStorage.setItem(LS_COST_LEDGER_KEY, JSON.stringify(ledger));
  } catch {
    // Ignore quota errors
  }
}
