import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeStorageUrl,
  mergeHistoryRecords,
  mergeSavedVoiceLists,
  sanitizeFirestoreId,
} from './cloudHelpers.ts';
import type { HistoryRecord, VoiceEntry } from './types.ts';

test('sanitizeFirestoreId strips unsafe characters and matches strict rules regex', () => {
  const id = sanitizeFirestoreId('voices/my voice:01!@#');
  assert.match(id, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.equal(id, 'voices_my_voice_01');

  const fallback = sanitizeFirestoreId('///');
  assert.match(fallback, /^item_\d+$/);
});

test('isSafeStorageUrl strictly allows Firebase Storage HTTPS URLs and blocks unsafe schemes', () => {
  assert.equal(
    isSafeStorageUrl('https://firebasestorage.googleapis.com/v0/b/my-proj/o/users%2Fu1%2Faudio%2Fr1.mp3?alt=media'),
    true,
  );
  assert.equal(isSafeStorageUrl('https://storage.googleapis.com/my-bucket/audio.mp3'), true);
  assert.equal(isSafeStorageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeStorageUrl('data:audio/mp3;base64,AAAA'), false);
  assert.equal(isSafeStorageUrl('http://firebasestorage.googleapis.com/insecure.mp3'), false);
  assert.equal(isSafeStorageUrl('https://evil.example.com/audio.mp3'), false);
});

test('mergeHistoryRecords preserves local blobs while inheriting cloud URLs and sorts newest first', () => {
  const fakeBlob = new Blob(['audio'], { type: 'audio/wav' });
  const local: HistoryRecord[] = [
    {
      id: 'rec-1',
      title: 'Local + Cloud',
      textPreview: 'Hello',
      mode: 'single',
      model: 'gemini-3.8-flash-tts',
      language: 'th',
      voiceName: 'Kore',
      voiceRef: 'Kore',
      ultraHuman: true,
      autoDirected: false,
      durationSec: 3,
      fileSizeBytes: 1000,
      createdAt: 200,
      segments: [],
      audioBlob: fakeBlob,
    },
  ];
  const cloud: HistoryRecord[] = [
    {
      id: 'rec-1',
      title: 'Local + Cloud',
      textPreview: 'Hello',
      mode: 'single',
      model: 'gemini-3.8-flash-tts',
      language: 'th',
      voiceName: 'Kore',
      voiceRef: 'Kore',
      ultraHuman: true,
      autoDirected: false,
      durationSec: 3,
      fileSizeBytes: 500,
      createdAt: 200,
      segments: [],
      audioUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/a.mp3',
      syncedToCloud: true,
      audioBlob: null,
    },
    {
      id: 'rec-2',
      title: 'From Phone',
      textPreview: 'Hi from phone',
      mode: 'single',
      model: 'gemini-3.8-flash-tts',
      language: 'th',
      voiceName: 'Puck',
      voiceRef: 'Puck',
      ultraHuman: true,
      autoDirected: false,
      durationSec: 4,
      fileSizeBytes: 600,
      createdAt: 500,
      segments: [],
      audioUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/b.mp3',
      syncedToCloud: true,
      audioBlob: null,
    },
  ];

  const merged = mergeHistoryRecords(local, cloud);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'rec-2');
  assert.equal(merged[1].id, 'rec-1');
  assert.equal(merged[1].audioBlob, fakeBlob);
  assert.equal(merged[1].syncedToCloud, true);
  assert.equal(merged[1].audioUrl, 'https://firebasestorage.googleapis.com/v0/b/x/o/a.mp3');
});

test('mergeSavedVoiceLists deduplicates case-insensitively by voiceRef', () => {
  const v1: VoiceEntry = {
    id: '1',
    name: 'Kore',
    kind: 'prebuilt',
    voiceRef: 'Kore',
    gender: 'female',
    traitEn: '',
    traitTh: '',
    descriptionEn: '',
    descriptionTh: '',
  };
  const v2: VoiceEntry = { ...v1, id: '2', voiceRef: 'kore' };
  const v3: VoiceEntry = { ...v1, id: '3', name: 'Puck', voiceRef: 'Puck' };
  const merged = mergeSavedVoiceLists([v1], [v2, v3]);
  assert.equal(merged.length, 2);
  assert.deepEqual(
    merged.map((v) => v.voiceRef),
    ['Kore', 'Puck'],
  );
});
