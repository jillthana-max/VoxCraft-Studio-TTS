import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLONE_READING_SCRIPTS,
  CONSENT_STATEMENTS,
  DEFAULT_CLONE_SCRIPT_LANG,
  consentPronunciationFor,
  consentStatementFor,
  cloneErrorText,
  nextCloneScriptIndex,
} from './cloneScripts.ts';

test('Thai consent statement is the exact th-TH phrase Google requires; English stays available', () => {
  assert.equal(
    CONSENT_STATEMENTS.th,
    'ฉันเป็นเจ้าของเสียงนี้ และฉันยินยอมให้ Google ใช้เสียงนี้เพื่อสร้างแบบจำลองเสียงสังเคราะห์',
  );
  assert.equal(
    CONSENT_STATEMENTS.en,
    'I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.',
  );
  assert.equal(DEFAULT_CLONE_SCRIPT_LANG, 'th');
  assert.equal(consentStatementFor('th'), CONSENT_STATEMENTS.th);
  assert.equal(consentStatementFor('en'), CONSENT_STATEMENTS.en);
});

test('every language has at least two non-empty reading scripts', () => {
  for (const lang of ['th', 'en'] as const) {
    assert.ok(CLONE_READING_SCRIPTS[lang].length >= 2, lang);
    for (const s of CLONE_READING_SCRIPTS[lang]) assert.ok(s.trim().length > 80, `${lang}: ${s}`);
  }
});

test('nextCloneScriptIndex cycles through the scripts', () => {
  const n = CLONE_READING_SCRIPTS.th.length;
  assert.equal(nextCloneScriptIndex('th', 0), 1 % n);
  assert.equal(nextCloneScriptIndex('th', n - 1), 0);
});

test('cloneErrorText explains Google voice verification failures in the UI language', () => {
  assert.match(cloneErrorText('VOICE_CONSENT_MISMATCH', 'th') ?? '', /ประโยคยืนยัน/);
  assert.match(cloneErrorText('VOICE_SPEAKER_MISMATCH', 'th') ?? '', /คนเดียวกัน/);
  assert.match(cloneErrorText('VOICE_AUDIO_REJECTED', 'en') ?? '', /human/);
  assert.equal(cloneErrorText('UPSTREAM_BAD_REQUEST', 'th'), null);
  assert.equal(cloneErrorText(undefined, 'th'), null);
});

test('English consent statement has a Thai pronunciation guide; Thai needs none', () => {
  assert.match(consentPronunciationFor('en') ?? '', /^ไอ แอม/);
  assert.equal(consentPronunciationFor('th'), null);
});

test('cloneErrorText explains a blocked voice-design prompt', () => {
  assert.match(cloneErrorText('VOICE_PROMPT_BLOCKED', 'th') ?? '', /คำบรรยาย/);
});
