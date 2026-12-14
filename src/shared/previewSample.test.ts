import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PREBUILT_GEMINI_VOICES,
  getVoicePreviewCacheKey,
  getVoicePreviewSample,
} from './catalog';

test('Thai and Auto preview scripts use female polite particles for female voices', () => {
  for (const lang of ['th', 'auto']) {
    const sample = getVoicePreviewSample(lang, 'female');
    assert.ok(sample.includes('สวัสดีค่ะ'), `Expected สวัสดีค่ะ for ${lang} female voice`);
    assert.ok(!sample.includes('ครับ'), `Did not expect ครับ for ${lang} female voice`);
  }
});

test('Thai and Auto preview scripts use male polite particles for male voices', () => {
  for (const lang of ['th', 'auto']) {
    const sample = getVoicePreviewSample(lang, 'male');
    assert.ok(sample.includes('สวัสดีครับ'), `Expected สวัสดีครับ for ${lang} male voice`);
    assert.ok(!sample.includes('ค่ะ') && !sample.includes('คะ'), `Did not expect ค่ะ/คะ for ${lang} male voice`);
  }
});

test('Thai and Auto preview scripts stay gender-neutral for neutral voices', () => {
  for (const lang of ['th', 'auto']) {
    const sample = getVoicePreviewSample(lang, 'neutral');
    assert.ok(sample.includes('สวัสดี'), `Expected สวัสดี for ${lang} neutral voice`);
    assert.ok(!sample.includes('ครับ'), `Did not expect ครับ for ${lang} neutral voice`);
    assert.ok(!sample.includes('ค่ะ') && !sample.includes('คะ'), `Did not expect ค่ะ/คะ for ${lang} neutral voice`);
  }
});

test('Spanish and French preview scripts match speaker gender', () => {
  assert.ok(getVoicePreviewSample('es', 'female').includes('bienvenida'));
  assert.ok(getVoicePreviewSample('es', 'male').includes('bienvenido'));
  assert.ok(getVoicePreviewSample('fr', 'female').includes('prête'));
  assert.ok(getVoicePreviewSample('fr', 'male').includes('prêt '));
});

test('Every prebuilt female voice resolves to female Thai preview script', () => {
  const femaleVoices = PREBUILT_GEMINI_VOICES.filter((v) => v.gender === 'female');
  assert.ok(femaleVoices.length >= 10);
  for (const voice of femaleVoices) {
    const sample = getVoicePreviewSample('th', voice.gender);
    assert.ok(sample.includes('สวัสดีค่ะ'));
    assert.ok(!sample.includes('ครับ'));
  }
});

test('Preview cache keys include gender and version to invalidate stale male-only cache entries', () => {
  const femaleKey = getVoicePreviewCacheKey('Kore', 'th', 'female');
  const maleKey = getVoicePreviewCacheKey('Puck', 'th', 'male');
  assert.equal(femaleKey, 'Kore:th:female:v2');
  assert.equal(maleKey, 'Puck:th:male:v2');
  assert.notEqual(femaleKey, 'Kore:th');
});
