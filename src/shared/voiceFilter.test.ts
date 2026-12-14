import test from 'node:test';
import assert from 'node:assert/strict';
import { PREBUILT_GEMINI_VOICES } from './catalog';
import {
  appendNewCatalogVoices,
  countActiveVoiceFilters,
  DEFAULT_VOICE_FILTERS,
  filterVoices,
  isVoiceFavorited,
  mergeVoiceLists,
  normalizeContexts,
  normalizeGender,
  normalizePitch,
  normalizeVoiceRefKey,
  toggleFavoriteVoiceList,
} from './voiceFilter';
import type { VoiceEntry } from './types';

test('filterVoices filters by gender, pitch, and context accurately', () => {
  const lowMale = filterVoices(PREBUILT_GEMINI_VOICES, {
    ...DEFAULT_VOICE_FILTERS,
    gender: 'male',
    pitch: 'low',
  });
  assert.ok(lowMale.length > 0);
  assert.ok(lowMale.every((v) => v.gender === 'male' && v.pitch === 'low'));

  const femalePodcast = filterVoices(PREBUILT_GEMINI_VOICES, {
    ...DEFAULT_VOICE_FILTERS,
    gender: 'female',
    context: 'Podcast',
  });
  assert.ok(femalePodcast.length > 0);
  assert.ok(
    femalePodcast.every((v) => v.gender === 'female' && v.contexts?.includes('Podcast')),
  );
});

test('filterVoices matches language codes and multilingual voices', () => {
  const extended: VoiceEntry[] = [
    {
      id: 'ext-1',
      name: 'Niran Thai',
      kind: 'prebuilt',
      voiceRef: 'voice_ext_th_1',
      gender: 'male',
      pitch: 'medium',
      languageCode: 'th-TH',
      contexts: ['Podcast'],
      traitEn: 'Warm',
      traitTh: 'อบอุ่น',
      descriptionEn: 'Warm Thai host',
      descriptionTh: 'พิธีกรไทยโทนอุ่น',
      fromExtendedCatalog: true,
    },
    {
      id: 'ext-2',
      name: 'Sakura JP',
      kind: 'prebuilt',
      voiceRef: 'voice_ext_jp_1',
      gender: 'female',
      pitch: 'high',
      languageCode: 'ja-JP',
      contexts: ['Audiobook'],
      traitEn: 'Bright',
      traitTh: 'สดใส',
      descriptionEn: 'Bright Japanese narrator',
      descriptionTh: 'เสียงญี่ปุ่นสดใส',
      fromExtendedCatalog: true,
    },
  ];

  const thaiOnly = filterVoices(extended, {
    ...DEFAULT_VOICE_FILTERS,
    languageCode: 'th-TH',
  });
  assert.equal(thaiOnly.length, 1);
  assert.equal(thaiOnly[0].voiceRef, 'voice_ext_th_1');
});

test('mergeVoiceLists keeps custom, classic, then extended in stable append order without duplicates', () => {
  const custom: VoiceEntry = {
    id: 'c1',
    name: 'My Voice',
    kind: 'cloned_id',
    voiceRef: 'voice_mine',
    gender: 'neutral',
    traitEn: 'Custom',
    traitTh: 'ส่วนตัว',
    descriptionEn: '',
    descriptionTh: '',
  };
  const page1: VoiceEntry[] = [
    {
      id: 'ext-a',
      name: 'Zara',
      kind: 'prebuilt',
      voiceRef: 'voice_zara',
      gender: 'female',
      traitEn: 'Warm',
      traitTh: 'อบอุ่น',
      descriptionEn: '',
      descriptionTh: '',
      fromExtendedCatalog: true,
    },
  ];
  const page2: VoiceEntry[] = [
    {
      id: 'ext-b',
      name: 'Aaron',
      kind: 'prebuilt',
      voiceRef: 'voice_aaron',
      gender: 'male',
      traitEn: 'Clear',
      traitTh: 'ชัดเจน',
      descriptionEn: '',
      descriptionTh: '',
      fromExtendedCatalog: true,
    },
  ];

  const beforeLoadMore = mergeVoiceLists([custom], PREBUILT_GEMINI_VOICES, page1);
  const alreadyShown = new Set(beforeLoadMore.map((v) => normalizeVoiceRefKey(v.voiceRef)));
  const { merged: extendedAfter, addedRefs } = appendNewCatalogVoices(page1, page2, alreadyShown);
  const afterLoadMore = mergeVoiceLists([custom], PREBUILT_GEMINI_VOICES, extendedAfter);

  // Exact prefix preserved — existing cards never move or mix with newly loaded voices
  assert.deepEqual(
    afterLoadMore.slice(0, beforeLoadMore.length).map((v) => v.voiceRef),
    beforeLoadMore.map((v) => v.voiceRef),
  );
  // Newly loaded voice ("Aaron") stays strictly at the bottom despite alphabetically starting with A
  assert.equal(afterLoadMore[afterLoadMore.length - 1].voiceRef, 'voice_aaron');
  assert.deepEqual(addedRefs, ['voice_aaron']);
});

test('favorite voice toggling and onlyFavorites filtering work cleanly', () => {
  const kore = PREBUILT_GEMINI_VOICES[0];
  const puck = PREBUILT_GEMINI_VOICES[1];

  let favs = toggleFavoriteVoiceList([], kore);
  favs = toggleFavoriteVoiceList(favs, puck);
  assert.equal(favs.length, 2);

  const favRefs = new Set(favs.map((v) => normalizeVoiceRefKey(v.voiceRef)));
  assert.equal(isVoiceFavorited(favRefs, kore.voiceRef), true);
  assert.equal(isVoiceFavorited(favRefs, 'NonExistent'), false);

  const filtered = filterVoices(
    PREBUILT_GEMINI_VOICES,
    { ...DEFAULT_VOICE_FILTERS, onlyFavorites: true },
    favRefs,
  );
  assert.equal(filtered.length, 2);

  // Toggling Kore again removes it
  favs = toggleFavoriteVoiceList(favs, kore);
  assert.equal(favs.length, 1);
  assert.equal(favs[0].voiceRef, puck.voiceRef);
});

test('normalizers and active filter counter work cleanly', () => {
  assert.equal(normalizePitch('Deep Low'), 'low');
  assert.equal(normalizePitch('Medium'), 'medium');
  assert.equal(normalizePitch('High Bright'), 'high');
  assert.equal(normalizeGender('FEMALE'), 'female');
  assert.equal(normalizeGender('male'), 'male');
  assert.deepEqual(normalizeContexts(['Audiobook', 'News']), ['Audiobook', 'News']);

  assert.equal(countActiveVoiceFilters(DEFAULT_VOICE_FILTERS), 0);
  assert.equal(
    countActiveVoiceFilters({
      ...DEFAULT_VOICE_FILTERS,
      gender: 'female',
      pitch: 'low',
      context: 'Podcast',
      onlyFavorites: true,
    }),
    4,
  );
});
