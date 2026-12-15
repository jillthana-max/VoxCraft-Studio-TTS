import test from 'node:test';
import assert from 'node:assert/strict';
import {
  botSpeakBillableChars,
  handleMcpJsonRpc,
  MCP_TOOLS,
  validateBotDirectPayload,
  validateBotSpeakPayload,
} from './botMcp.ts';
import { DEFAULT_PRICING, quoteSpeak } from '../shared/pricing.ts';

test('validateBotSpeakPayload enforces required text and normalizes defaults', () => {
  const empty = validateBotSpeakPayload({ text: '   ' });
  assert.equal(empty.ok, false);

  const badFormat = validateBotSpeakPayload({ text: 'สวัสดี', format: 'ogg' });
  assert.equal(badFormat.ok, false);

  const valid = validateBotSpeakPayload({
    text: 'สวัสดีครับ ทดสอบบอท',
    speed: 9.9,
    voice: 'Zephyr',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.voice, 'Zephyr');
    assert.equal(valid.data.format, 'mp3');
    assert.equal(valid.data.speed, 1.4);
    assert.equal(valid.data.model, 'gemini-3.8-flash-tts');
    assert.equal(valid.data.ultraHuman, true);
  }
});

test('MCP Streamable HTTP handles initialize, notifications/initialized (202), and tools/list', async () => {
  const noopHandlers = {
    generateSpeech: async () => {
      throw new Error('not called');
    },
    autoDirectScript: async () => {
      throw new Error('not called');
    },
    listCustomVoices: async () => [],
  };

  const init = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    },
    noopHandlers,
  );
  assert.equal(init.status, 200);
  const initBody = init.body as { result: { protocolVersion: string; serverInfo: { name: string } } };
  assert.equal(initBody.result.protocolVersion, '2025-03-26');
  assert.equal(initBody.result.serverInfo.name, 'voxcraft-studio-mcp');

  const notif = await handleMcpJsonRpc(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    noopHandlers,
  );
  assert.equal(notif.status, 202);
  assert.equal(notif.body, null);

  const list = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    noopHandlers,
  );
  assert.equal(list.status, 200);
  const listBody = list.body as { result: { tools: typeof MCP_TOOLS } };
  assert.equal(listBody.result.tools.length, 3);
  assert.deepEqual(
    listBody.result.tools.map((t) => t.name),
    ['generate_speech', 'auto_direct_script', 'list_voices'],
  );
});

test('MCP tools/call executes list_voices and generate_speech cleanly', async () => {
  const handlers = {
    generateSpeech: async (input: { voice: string; format: 'mp3' | 'wav' }) => ({
      audioBase64: 'SUQzAwAAAA==',
      mimeType: input.format === 'mp3' ? 'audio/mpeg' : 'audio/wav',
      format: input.format,
      durationSec: 2.5,
      fileSizeBytes: 4200,
      modelUsed: 'gemini-3.8-flash-tts',
      voiceUsed: input.voice,
      usage: {
        model: 'gemini-3.8-flash-tts',
        action: 'generate' as const,
        inputTokens: 12,
        outputTokens: 80,
        estimatedCostUsd: 0.000726,
        estimatedCostThb: 0.025,
        timestamp: 1700000000000,
      },
    }),
    autoDirectScript: async () => ({
      text: '<breath> Hello [พัก 0.5 วิ]',
      segments: ['<breath> Hello [พัก 0.5 วิ]'],
      unchanged: 0,
      usage: {
        model: 'gemini-4-hydrogen',
        action: 'direct' as const,
        inputTokens: 50,
        outputTokens: 60,
        estimatedCostUsd: 0.0002,
        estimatedCostThb: 0.007,
        timestamp: 1700000000000,
      },
    }),
    listCustomVoices: async () => [
      { voiceRef: 'voice_myclone', name: 'Jill Clone', kind: 'replicated', description: 'Owner' },
    ],
  };

  const voicesRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_voices', arguments: { search: 'Jill' } },
    },
    handlers,
  );
  assert.equal(voicesRes.status, 200);
  const voicesBody = voicesRes.body as {
    result: { isError: boolean; content: Array<{ type: string; text: string }> };
  };
  assert.equal(voicesBody.result.isError, false);
  assert.match(voicesBody.result.content[0].text, /voice_myclone/);

  const speakRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'generate_speech',
        arguments: { text: 'ทดสอบเสียง', voice: 'Kore', format: 'mp3' },
      },
    },
    handlers,
  );
  assert.equal(speakRes.status, 200);
  const speakBody = speakRes.body as {
    result: {
      isError: boolean;
      content: Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
    };
  };
  assert.equal(speakBody.result.isError, false);
  assert.equal(speakBody.result.content[0].type, 'audio');
  assert.equal(speakBody.result.content[0].mimeType, 'audio/mpeg');
  assert.equal(speakBody.result.content[0].data, 'SUQzAwAAAA==');
});

test('validateBotSpeakPayload reads forceNew (default false)', () => {
  const plain = validateBotSpeakPayload({ text: 'hi' });
  assert.equal(plain.ok && plain.data.forceNew, false);
  const forced = validateBotSpeakPayload({ text: 'hi', forceNew: true });
  assert.equal(forced.ok && forced.data.forceNew, true);
});

test('MCP generate_speech reports reused and auto_direct_script forwards forceNew', async () => {
  let directForceNew: boolean | undefined;
  const usage = { model: 'm', action: 'generate' as const, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, estimatedCostThb: 0, timestamp: 1 };
  const handlers = {
    generateSpeech: async () => ({
      audioBase64: 'AA==', mimeType: 'audio/mpeg', format: 'mp3' as const, durationSec: 1, fileSizeBytes: 1,
      modelUsed: 'm', voiceUsed: 'Kore', usage, reused: true,
    }),
    autoDirectScript: async (input: { segments: string[]; forceNew: boolean }) => {
      directForceNew = input.forceNew;
      return { text: input.segments.join('\n'), segments: input.segments, unchanged: 0, usage, reused: false };
    },
    listCustomVoices: async () => [],
  };
  const speak = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'generate_speech', arguments: { text: 'x' } } },
    handlers,
  );
  const content = (speak.body as { result: { content: Array<{ type: string; text?: string }> } }).result.content;
  assert.equal(JSON.parse(content[1].text as string).reused, true);

  await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'auto_direct_script', arguments: { text: 'x', forceNew: true } } },
    handlers,
  );
  assert.equal(directForceNew, true);
});

test('validateBotDirectPayload accepts single text (no split) or segments array, and ignores legacy args', () => {
  const fromText = validateBotDirectPayload({ text: 'สวัสดีค่ะ วันนี้อากาศดี', language: 'th', mode: 'dual', ultraHuman: false });
  assert.equal(fromText.ok, true);
  if (fromText.ok) {
    assert.deepEqual(fromText.data.segments, ['สวัสดีค่ะ วันนี้อากาศดี']);
    assert.equal(fromText.data.language, 'th');
    assert.equal(fromText.data.forceNew, false);
  }

  const fromSegments = validateBotDirectPayload({ segments: ['ท่อนหนึ่ง', ' ท่อนสอง '], forceNew: true });
  assert.equal(fromSegments.ok, true);
  if (fromSegments.ok) {
    assert.deepEqual(fromSegments.data.segments, ['ท่อนหนึ่ง', 'ท่อนสอง']);
    assert.equal(fromSegments.data.forceNew, true);
  }

  assert.equal(validateBotDirectPayload({}).ok, false);
  assert.equal(validateBotDirectPayload({ segments: [] }).ok, false);
  assert.equal(validateBotDirectPayload({ segments: Array(31).fill('x') }).ok, false);
  assert.equal(validateBotDirectPayload({ text: 'x'.repeat(15001) }).ok, false);
});

test('BL-061: validateBotSpeakPayload accepts structured segments and defensive JSON strings', () => {
  // 1. Direct string[] segments from new auto_direct_script
  const fromStrings = validateBotSpeakPayload({
    segments: ['<breath> สวัสดีค่ะ [พัก 0.5 วิ]', 'ยินดีต้อนรับค่ะ'],
  });
  assert.equal(fromStrings.ok, true);
  if (fromStrings.ok) {
    assert.equal(fromStrings.data.text, '<breath> สวัสดีค่ะ [พัก 0.5 วิ]\nยินดีต้อนรับค่ะ');
  }

  // 2. Legacy structured segment objects with pauseAfterMs (capped at 3s)
  const fromLegacyObjs = validateBotSpeakPayload({
    segments: [
      { speaker: 'A', text: 'สวัสดีค่ะ', pauseAfterMs: 800 },
      { speaker: 'A', text: 'ลาก่อน [พัก 0.5 วิ]', pauseAfterMs: 500 },
      { speaker: 'A', text: 'พักยาว', pauseAfterMs: 9000 },
    ],
  });
  assert.equal(fromLegacyObjs.ok, true);
  if (fromLegacyObjs.ok) {
    assert.equal(
      fromLegacyObjs.data.text,
      'สวัสดีค่ะ [พัก 0.8 วิ]\nลาก่อน [พัก 0.5 วิ]\nพักยาว [พัก 3 วิ]',
    );
  }

  // 3. Defensive: JSON string from new auto_direct_script pasted into "text"
  const fromNewJson = validateBotSpeakPayload({
    text: JSON.stringify({
      text: '<breath> สวัสดี [พัก 0.5 วิ] ครับ',
      segments: ['<breath> สวัสดี [พัก 0.5 วิ] ครับ'],
      unchanged: 0,
    }),
  });
  assert.equal(fromNewJson.ok, true);
  if (fromNewJson.ok) {
    assert.equal(fromNewJson.data.text, '<breath> สวัสดี [พัก 0.5 วิ] ครับ');
  }

  // 4. Defensive: JSON string from legacy auto_direct_script pasted into "text"
  const fromLegacyJson = validateBotSpeakPayload({
    text: JSON.stringify({
      directorNotes: 'warm',
      segments: [{ speaker: 'A', text: 'ประโยคแรก', pauseAfterMs: 600 }, { speaker: 'A', text: 'ประโยคสอง' }],
    }),
  });
  assert.equal(fromLegacyJson.ok, true);
  if (fromLegacyJson.ok) {
    assert.equal(fromLegacyJson.data.text, 'ประโยคแรก [พัก 0.6 วิ]\nประโยคสอง');
  }

  // 5. Defensive: JSON string array of segments
  const fromJsonArray = validateBotSpeakPayload({
    text: JSON.stringify(['ท่อน 1', 'ท่อน 2']),
  });
  assert.equal(fromJsonArray.ok, true);
  if (fromJsonArray.ok) {
    assert.equal(fromJsonArray.data.text, 'ท่อน 1\nท่อน 2');
  }

  // 6. Plain script starting with a pause tag (starts with '[') is NOT broken by JSON parsing
  const leadingPause = validateBotSpeakPayload({
    text: '[พัก 0.5 วิ] สวัสดีค่ะ',
  });
  assert.equal(leadingPause.ok, true);
  if (leadingPause.ok) {
    assert.equal(leadingPause.data.text, '[พัก 0.5 วิ] สวัสดีค่ะ');
  }
});

test('MCP auto_direct_script returns natural-voice output that feeds directly into generate_speech', async () => {
  let receivedSpeakText = '';
  const usage = {
    model: 'gemini-4-hydrogen',
    action: 'direct' as const,
    inputTokens: 20,
    outputTokens: 20,
    estimatedCostUsd: 0.0001,
    estimatedCostThb: 0.003,
    timestamp: 1,
  };
  const handlers = {
    generateSpeech: async (input: { text: string; voice: string; format: 'mp3' | 'wav' }) => {
      receivedSpeakText = input.text;
      return {
        audioBase64: 'AA==',
        mimeType: 'audio/mpeg',
        format: input.format,
        durationSec: 2,
        fileSizeBytes: 100,
        modelUsed: 'gemini-3.8-flash-tts',
        voiceUsed: input.voice,
        usage: { ...usage, action: 'generate' as const },
      };
    },
    autoDirectScript: async (input: { segments: string[]; language: string; forceNew: boolean }) => ({
      text: input.segments.map((s) => `<breath> ${s} [พัก 0.5 วิ]`).join('\n'),
      segments: input.segments.map((s) => `<breath> ${s} [พัก 0.5 วิ]`),
      unchanged: 0,
      usage,
      reused: false,
    }),
    listCustomVoices: async () => [],
  };

  const directRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'auto_direct_script', arguments: { segments: ['สวัสดีค่ะ', 'วันนี้มีข่าวดี'] } },
    },
    handlers,
  );
  const directText = (directRes.body as { result: { content: Array<{ text: string }> } }).result.content[0].text;
  const directOut = JSON.parse(directText) as { text: string; segments: string[]; unchanged: number };
  assert.equal(directOut.segments.length, 2);
  assert.equal(directOut.text, '<breath> สวัสดีค่ะ [พัก 0.5 วิ]\n<breath> วันนี้มีข่าวดี [พัก 0.5 วิ]');

  // Pass segments directly to generate_speech
  const speakRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'generate_speech', arguments: { segments: directOut.segments } },
    },
    handlers,
  );
  assert.equal((speakRes.body as { result: { isError: boolean } }).result.isError, false);
  assert.equal(receivedSpeakText, directOut.text);
});

test('botSpeakBillableChars bills pauses at 10 chars/sec (max 3s per tag) plus style length', () => {
  // 100 chars + 2s pause (20 chars) + 5s pause capped at 3s (30 chars) + 10-char style = 160 chars
  const text = `${'a'.repeat(100)}[พัก 2 วิ][พัก 5 วิ]`;
  const chars = botSpeakBillableChars({ text, style: 'warm voice' });
  assert.equal(chars, 160);
  // Matches web quoteSpeak: 160 * 40 / 100 = 64 credits on gemini-3.8-flash-tts
  assert.equal(quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', chars), 64);
});

test('MCP tool schemas avoid oneOf/anyOf/allOf/$ref (some LLM providers reject them as "recursive schemas")', () => {
  const text = JSON.stringify(MCP_TOOLS);
  for (const keyword of ['oneOf', 'anyOf', 'allOf', '$ref']) {
    assert.equal(text.includes(`"${keyword}"`), false, `${keyword} must not appear in MCP tool schemas`);
  }
});
