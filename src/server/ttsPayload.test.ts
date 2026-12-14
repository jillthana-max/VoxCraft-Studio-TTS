import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStyleDirective,
  buildVoiceConfig,
  isCustomVoiceId,
  sanitizeTextForModel,
  splitTextIntoSegments,
  validateSpeakRequest,
  billableChars,
} from './ttsPayload';

test('isCustomVoiceId recognizes voice_ and voicekey_ custom IDs', () => {
  assert.equal(isCustomVoiceId('voice_abc123'), true);
  assert.equal(isCustomVoiceId('voicekey_xyz987'), true);
  assert.equal(isCustomVoiceId('Kore'), false);
  assert.equal(isCustomVoiceId('Puck'), false);
});

test('buildVoiceConfig routes custom and extended catalog IDs to voice field and classic 30 names to prebuiltVoiceConfig', () => {
  assert.deepEqual(buildVoiceConfig('voice_myclone42'), { voice: 'voice_myclone42' });
  assert.deepEqual(buildVoiceConfig('en-US-Studio-O'), { voice: 'en-US-Studio-O' });
  assert.deepEqual(buildVoiceConfig('Kore'), {
    prebuiltVoiceConfig: { voiceName: 'Kore' },
  });
});

test('buildStyleDirective composes emotion, speed, language, and ultra-human cues', () => {
  const directive = buildStyleDirective({
    emotion: 'warm',
    customStyle: 'close-mic storytelling',
    language: 'th',
    speed: 0.85,
    ultraHuman: true,
  });

  assert.match(directive, /Warm, welcoming/i);
  assert.match(directive, /close-mic storytelling/i);
  assert.match(directive, /slightly slower/i);
  assert.match(directive, /Thai/i);
  assert.match(directive, /ultra-realistic human presence/i);
});

test('sanitizeTextForModel keeps vocal bursts on 3.8 Flash TTS and cleans them on 2.5 preview models', () => {
  const sample = 'Hello! <breath> That was funny <laugh> |yeah|';
  assert.equal(sanitizeTextForModel(sample, 'gemini-3.8-flash-tts'), sample);

  const cleaned = sanitizeTextForModel(sample, 'gemini-2.5-flash-preview-tts');
  assert.equal(cleaned.includes('<breath>'), false);
  assert.equal(cleaned.includes('<laugh>'), false);
  assert.equal(cleaned.includes('|yeah|'), false);
});

test('splitTextIntoSegments breaks paragraphs and sentences cleanly', () => {
  const input = 'First sentence. Second sentence!\n\nThird paragraph here.';
  const parts = splitTextIntoSegments(input);
  assert.deepEqual(parts, ['First sentence.', 'Second sentence!', 'Third paragraph here.']);
});

test('validateSpeakRequest rejects empty segments and normalizes valid requests', () => {
  const invalid = validateSpeakRequest({ segments: [{ speaker: 'A', text: '   ', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 }] });
  assert.equal(invalid.ok, false);

  const valid = validateSpeakRequest({
    model: 'gemini-3.8-flash-tts',
    mode: 'segments',
    voiceRef: 'voice_demo1',
    ultraHuman: true,
    segments: [
      { speaker: 'A', text: 'Hello world', emotion: 'excited', customStyle: '', speed: 1.5, pauseAfterMs: 5000 },
    ],
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.voiceRef, 'voice_demo1');
    assert.equal(valid.data.segments[0].speed, 1.4); // clamped
    assert.equal(valid.data.segments[0].pauseAfterMs, 3000); // clamped
  }
});

test('validateSpeakRequest keeps a well-formed saveToHistory and cleans it', () => {
  const seg = { speaker: 'A' as const, text: 'hi', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 };
  const ok = validateSpeakRequest({
    segments: [seg],
    saveToHistory: { id: 'rec-1/../x', title: 'T'.repeat(300), voiceName: 'Kore', autoDirected: true },
  });
  assert.ok(ok.ok);
  const h = ok.ok ? ok.data.saveToHistory : undefined;
  assert.ok(h);
  assert.match(h!.id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(h!.title.length, 160);
  assert.equal(h!.autoDirected, true);

  const none = validateSpeakRequest({ segments: [seg] });
  assert.equal(none.ok && none.data.saveToHistory, undefined);
  const junk = validateSpeakRequest({ segments: [seg], saveToHistory: 'yes' as never });
  assert.equal(junk.ok && junk.data.saveToHistory, undefined);
});

test('validateSpeakRequest caps style, emotion and speaker name lengths', () => {
  const r = validateSpeakRequest({
    model: 'gemini-3.8-flash-tts',
    globalStyle: 'g'.repeat(5000),
    speakerAName: 'n'.repeat(500),
    segments: [{ speaker: 'A', text: 'hi', emotion: 'e'.repeat(500), customStyle: 'c'.repeat(30000), speed: 1, pauseAfterMs: 0 }],
  } as never);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.data.globalStyle?.length, 300);
  assert.equal(r.data.segments[0].customStyle.length, 300);
  assert.equal(r.data.segments[0].emotion.length, 60);
  assert.equal(r.data.speakerAName?.length, 40);
});

test('billableChars counts text plus the style sent with each segment', () => {
  const r = validateSpeakRequest({
    model: 'gemini-3.8-flash-tts',
    globalStyle: 'warm',
    segments: [
      { speaker: 'A', text: 'hello', emotion: 'natural', customStyle: 'whisper', speed: 1, pauseAfterMs: 0 },
      { speaker: 'A', text: 'world', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 },
    ],
  } as never);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  // 'hello' + 'whisper' (own style wins) + 'world' + 'warm' (falls back to global)
  assert.equal(billableChars(r.data), 5 + 7 + 5 + 4);
});

test('billableChars bills pause tags as 10 chars per second, not as their text', () => {
  const r = validateSpeakRequest({
    model: 'gemini-3.8-flash-tts',
    segments: [
      { speaker: 'A', text: 'hello [พัก 0.5 วิ] world', emotion: 'natural', customStyle: '', speed: 1, pauseAfterMs: 0 },
    ],
  } as never);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(billableChars(r.data), 'hello  world'.length + 5);
});

test('sanitizeTextForModel sends pause tags as [pause Xs] on 3.8 Flash TTS', () => {
  assert.equal(
    sanitizeTextForModel('สวัสดี [พัก 0.8 วิ] ค่ะ <breath>', 'gemini-3.8-flash-tts'),
    'สวัสดี [pause 0.8s] ค่ะ <breath>',
  );
});

test('sanitizeTextForModel turns pause tags into an ellipsis on models without tag support', () => {
  const out = sanitizeTextForModel('a [พัก 1 วิ] b', 'gemini-2.5-flash-preview-tts');
  assert.equal(out.includes('พัก'), false);
  assert.equal(out.includes('pause'), false);
  assert.equal(out, 'a ... b');
});
