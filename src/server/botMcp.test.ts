import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  botSpeakBillableChars,
  handleMcpJsonRpc,
  MAX_MCP_BATCH_SIZE,
  MAX_MCP_TOOL_CALLS_PER_POST,
  MCP_TOOLS,
  mcpHistoryScope,
  validateBotDirectPayload,
  validateBotSpeakPayload,
} from './botMcp.ts';
import { createSlidingWindowLimiter } from './authGuard.ts';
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
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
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
  assert.equal(listBody.result.tools.length, 5);
  assert.deepEqual(
    listBody.result.tools.map((t) => t.name),
    ['generate_speech', 'auto_direct_script', 'list_voices', 'list_recent_speech', 'get_speech'],
  );
  const genTool = listBody.result.tools.find((t) => t.name === 'generate_speech');
  assert.ok(genTool);
  assert.match(genTool.description, /archiveId/);
  assert.match(genTool.description, /get_speech/);
  assert.match(genTool.description, /naturalVoice=false/);
  assert.match(genTool.description, /naturalVoiceTags/);
  const genProps = genTool.inputSchema.properties as Record<
    string,
    { type: string; items?: { type: string; enum?: readonly string[] } }
  >;
  assert.equal(genProps.naturalVoice?.type, 'boolean');
  assert.equal(genProps.naturalVoiceTags?.type, 'array');
  assert.deepEqual(genProps.naturalVoiceTags?.items?.enum, ['breath', 'sigh', 'laugh', 'gasp']);
  const directTool = listBody.result.tools.find((t) => t.name === 'auto_direct_script');
  assert.ok(directTool);
  assert.match(directTool.description, /generate_speech/);
  const directProps = directTool.inputSchema.properties as Record<
    string,
    { type: string; items?: { type: string; enum?: readonly string[] } }
  >;
  assert.deepEqual(directProps.naturalVoiceTags?.items?.enum, ['breath', 'sigh', 'laugh', 'gasp']);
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
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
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

test('validateBotSpeakPayload defaults naturalVoice to true, honors false, and preserves segments', () => {
  const def = validateBotSpeakPayload({ text: 'สวัสดีครับ' });
  assert.equal(def.ok, true);
  if (def.ok) {
    assert.equal(def.data.naturalVoice, true);
    assert.equal(def.data.segments, undefined);
  }

  const off = validateBotSpeakPayload({ text: 'สวัสดีครับ', naturalVoice: false });
  assert.equal(off.ok, true);
  if (off.ok) assert.equal(off.data.naturalVoice, false);

  const segs = validateBotSpeakPayload({ segments: ['ท่อนหนึ่ง', 'ท่อนสอง'] });
  assert.equal(segs.ok, true);
  if (segs.ok) {
    assert.equal(segs.data.naturalVoice, true);
    assert.deepEqual(segs.data.segments, ['ท่อนหนึ่ง', 'ท่อนสอง']);
    assert.equal(segs.data.text, 'ท่อนหนึ่ง\nท่อนสอง');
  }
});

test('validateBotSpeakPayload and validateBotDirectPayload keep omitted naturalVoiceTags undefined (empty ok, dupes ok, unknown rejected)', () => {
  const defSpeak = validateBotSpeakPayload({ text: 'สวัสดี' });
  assert.equal(defSpeak.ok, true);
  if (defSpeak.ok) assert.equal(defSpeak.data.naturalVoiceTags, undefined);

  const defDirect = validateBotDirectPayload({ text: 'สวัสดี' });
  assert.equal(defDirect.ok, true);
  if (defDirect.ok) assert.equal(defDirect.data.naturalVoiceTags, undefined);

  const subsetSpeak = validateBotSpeakPayload({ text: 'สวัสดี', naturalVoiceTags: ['sigh', 'breath', 'breath'] });
  assert.equal(subsetSpeak.ok, true);
  if (subsetSpeak.ok) assert.deepEqual(subsetSpeak.data.naturalVoiceTags, ['breath', 'sigh']);

  const emptySpeak = validateBotSpeakPayload({ text: 'สวัสดี', naturalVoiceTags: [] });
  assert.equal(emptySpeak.ok, true);
  if (emptySpeak.ok) assert.deepEqual(emptySpeak.data.naturalVoiceTags, []);

  const badSpeak = validateBotSpeakPayload({ text: 'สวัสดี', naturalVoiceTags: ['breath', 'scream'] });
  assert.equal(badSpeak.ok, false);
  if (!badSpeak.ok) assert.match(badSpeak.error, /breath.*sigh.*laugh.*gasp/i);

  const badDirect = validateBotDirectPayload({ text: 'สวัสดี', naturalVoiceTags: ['whisper'] });
  assert.equal(badDirect.ok, false);
  if (!badDirect.ok) assert.match(badDirect.error, /breath.*sigh.*laugh.*gasp/i);

  const okDirect = validateBotDirectPayload({ text: 'สวัสดี', naturalVoiceTags: ['breath'] });
  assert.equal(okDirect.ok, true);
  if (okDirect.ok) assert.deepEqual(okDirect.data.naturalVoiceTags, ['breath']);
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
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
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
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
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
  // Matches web quoteSpeak: 160 * 80 / 100 = 128 credits on gemini-3.8-flash-tts
  assert.equal(quoteSpeak(DEFAULT_PRICING, 'gemini-3.8-flash-tts', chars), 128);
});

test('MCP tool schemas avoid oneOf/anyOf/allOf/$ref (some LLM providers reject them as "recursive schemas")', () => {
  const text = JSON.stringify(MCP_TOOLS);
  for (const keyword of ['oneOf', 'anyOf', 'allOf', '$ref']) {
    assert.equal(text.includes(`"${keyword}"`), false, `${keyword} must not appear in MCP tool schemas`);
  }
});

test('MCP generate_speech includes archiveId, downloadPath, and recovery hint (and omits them when archiveId is empty)', async () => {
  const usage = {
    model: 'gemini-3.8-flash-tts',
    action: 'generate' as const,
    inputTokens: 10,
    outputTokens: 20,
    estimatedCostUsd: 0.001,
    estimatedCostThb: 0.035,
    timestamp: 1700000000000,
  };
  let nextArchiveId = 'bot_1700000000000_abcd1234';
  const handlers = {
    generateSpeech: async () => ({
      archiveId: nextArchiveId,
      audioBase64: 'SUQzAwAAAA==',
      mimeType: 'audio/mpeg',
      format: 'mp3' as const,
      durationSec: 3.25,
      fileSizeBytes: 5120,
      modelUsed: 'gemini-3.8-flash-tts',
      voiceUsed: 'Kore',
      usage,
      reused: false,
      naturalVoice: { applied: true },
    }),
    autoDirectScript: async () => {
      throw new Error('not called');
    },
    listCustomVoices: async () => [],
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
  };

  const withId = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'generate_speech', arguments: { text: 'สวัสดี' } },
    },
    handlers,
  );
  const contentWithId = (
    withId.body as {
      result: { isError: boolean; content: Array<{ type: string; data?: string; mimeType?: string; text?: string }> };
    }
  ).result;
  assert.equal(contentWithId.isError, false);
  assert.equal(contentWithId.content[0].type, 'audio');
  assert.equal(contentWithId.content[0].data, 'SUQzAwAAAA==');
  const summaryWithId = JSON.parse(contentWithId.content[1].text as string) as Record<string, unknown>;
  assert.equal(summaryWithId.archiveId, 'bot_1700000000000_abcd1234');
  assert.equal(summaryWithId.downloadPath, '/api/bot/history/bot_1700000000000_abcd1234/audio?download=1');
  assert.match(String(summaryWithId.hint ?? ''), /get_speech/i);
  assert.deepEqual(summaryWithId.naturalVoice, { applied: true });

  // When archiving failed (empty archiveId), omit archiveId and downloadPath
  nextArchiveId = '';
  const withoutId = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'generate_speech', arguments: { text: 'สวัสดี' } },
    },
    handlers,
  );
  const contentWithoutId = (
    withoutId.body as { result: { isError: boolean; content: Array<{ type: string; text?: string }> } }
  ).result;
  assert.equal(contentWithoutId.isError, false);
  const summaryWithoutId = JSON.parse(contentWithoutId.content[1].text as string) as Record<string, unknown>;
  assert.equal('archiveId' in summaryWithoutId, false);
  assert.equal('downloadPath' in summaryWithoutId, false);
});

test('MCP list_recent_speech clamps limit 1..20 (default 10) and truncates textPreview to 60 chars', async () => {
  const seenLimits: number[] = [];
  const longText = 'ก'.repeat(120);
  const handlers = {
    generateSpeech: async () => {
      throw new Error('not called');
    },
    autoDirectScript: async () => {
      throw new Error('not called');
    },
    listCustomVoices: async () => [],
    listRecentSpeech: async (limit: number) => {
      seenLimits.push(limit);
      return [
        {
          archiveId: 'bot_1700000002000_bbbb2222',
          createdAt: new Date(1700000002000).toISOString(),
          durationSec: 4.5,
          format: 'mp3' as const,
          voiceUsed: 'Puck',
          textPreview: longText,
          sizeBytes: 8192,
        },
      ];
    },
    getSpeech: async () => null,
  };

  const defRes = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'list_recent_speech', arguments: {} } },
    handlers,
  );
  const hiRes = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'list_recent_speech', arguments: { limit: 99 } } },
    handlers,
  );
  const loRes = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'list_recent_speech', arguments: { limit: 0 } } },
    handlers,
  );
  assert.deepEqual(seenLimits, [10, 20, 1]);
  assert.equal((hiRes.body as { result: { isError: boolean } }).result.isError, false);
  assert.equal((loRes.body as { result: { isError: boolean } }).result.isError, false);

  const defResult = (defRes.body as { result: { isError: boolean; content: Array<{ type: string; text: string }> } }).result;
  assert.equal(defResult.isError, false);
  const parsed = JSON.parse(defResult.content[0].text) as {
    count: number;
    recordings: Array<{
      archiveId: string;
      createdAt: string;
      durationSec: number;
      format: string;
      voiceUsed: string;
      textPreview: string;
      sizeBytes: number;
    }>;
  };
  assert.equal(parsed.count, 1);
  assert.equal(parsed.recordings[0].archiveId, 'bot_1700000002000_bbbb2222');
  assert.equal(parsed.recordings[0].textPreview.length, 60);
  assert.equal(parsed.recordings[0].sizeBytes, 8192);
});

test('MCP get_speech returns stored audio, rejects unsafe IDs, and returns not-found error on miss', async () => {
  let getSpeechCalls = 0;
  const handlers = {
    generateSpeech: async () => {
      throw new Error('generateSpeech must not be called by get_speech');
    },
    autoDirectScript: async () => {
      throw new Error('not called');
    },
    listCustomVoices: async () => [],
    listRecentSpeech: async () => [],
    getSpeech: async (archiveId: string) => {
      getSpeechCalls += 1;
      if (archiveId === 'bot_1700000003000_cccc3333') {
        return {
          archiveId,
          audioBase64: 'UklGRg==',
          mimeType: 'audio/wav',
          format: 'wav' as const,
          fileSizeBytes: 4,
        };
      }
      return null;
    },
  };

  // Unsafe id must be rejected before calling handler
  const unsafe = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'get_speech', arguments: { archiveId: '../etc/passwd' } } },
    handlers,
  );
  assert.equal((unsafe.body as { result: { isError: boolean } }).result.isError, true);
  assert.equal(getSpeechCalls, 0);

  // Unknown/expired id -> tool error "not found or expired"
  const missing = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'get_speech', arguments: { archiveId: 'bot_1700000000000_deadbeef' } } },
    handlers,
  );
  const missingResult = (missing.body as { result: { isError: boolean; content: Array<{ text: string }> } }).result;
  assert.equal(missingResult.isError, true);
  assert.match(missingResult.content[0].text, /not found or expired/i);
  assert.equal(getSpeechCalls, 1);

  // Valid hit -> audio block + text summary
  const hit = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'get_speech', arguments: { archiveId: 'bot_1700000003000_cccc3333' } } },
    handlers,
  );
  const hitResult = (
    hit.body as {
      result: { isError: boolean; content: Array<{ type: string; data?: string; mimeType?: string; text?: string }> };
    }
  ).result;
  assert.equal(hitResult.isError, false);
  assert.equal(hitResult.content[0].type, 'audio');
  assert.equal(hitResult.content[0].data, 'UklGRg==');
  assert.equal(hitResult.content[0].mimeType, 'audio/wav');
  const summary = JSON.parse(hitResult.content[1].text as string) as Record<string, unknown>;
  assert.equal(summary.archiveId, 'bot_1700000003000_cccc3333');
  assert.equal(summary.downloadPath, '/api/bot/history/bot_1700000003000_cccc3333/audio?download=1');
  assert.equal(summary.format, 'wav');
  assert.equal(summary.fileSizeBytes, 4);
});

test('MCP list_recent_speech and get_speech enforce scope isolation between two keys/users', async () => {
  // Isolate botArchiveStore to in-memory mode (no ADC / Firestore)
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voxcraft-mcp-scope-'));
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.K_SERVICE;
  process.env.APPDATA = emptyDir;
  process.env.HOME = emptyDir;
  process.env.USERPROFILE = emptyDir;
  process.env.FIREBASE_PROJECT_ID = 'test-project';

  const store = await import('./botArchiveStore.ts');
  await store.clearAllBotRecords();

  const usage = {
    model: 'gemini-3.8-flash-tts',
    action: 'generate' as const,
    inputTokens: 5,
    outputTokens: 10,
    estimatedCostUsd: 0.0005,
    estimatedCostThb: 0.02,
    timestamp: Date.now(),
  };

  // Seed records for personal user A, personal user B, service key end user, and legacy (no ownerUid)
  const recA = await store.recordBotSpeechArchive({
    text: 'ข้อความของ user A ยาวๆ เพื่อทดสอบการตัดตัวอย่างที่หกสิบตัวอักษรพอดี 1234567890',
    voiceUsed: 'Kore',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'natural',
    style: '',
    format: 'mp3',
    mimeType: 'audio/mpeg',
    durationSec: 2.1,
    buffer: Buffer.from('audio-user-a'),
    source: 'mcp',
    usage,
    ownerUid: 'uid-alice',
  });
  const recB = await store.recordBotSpeechArchive({
    text: 'ข้อความของ user B',
    voiceUsed: 'Puck',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'warm',
    style: '',
    format: 'mp3',
    mimeType: 'audio/mpeg',
    durationSec: 1.5,
    buffer: Buffer.from('audio-user-b'),
    source: 'mcp',
    usage,
    ownerUid: 'uid-bob',
  });
  const recService = await store.recordBotSpeechArchive({
    text: 'ข้อความของ LINE user',
    voiceUsed: 'Zephyr',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'natural',
    style: '',
    format: 'wav',
    mimeType: 'audio/wav',
    durationSec: 3.0,
    buffer: Buffer.from('audio-line-u1'),
    source: 'mcp',
    usage,
    ownerUid: 'obo_line_U123',
  });
  await store.recordBotSpeechArchive({
    text: 'legacy record without ownerUid',
    voiceUsed: 'Kore',
    modelUsed: 'gemini-3.8-flash-tts',
    language: 'th',
    emotion: 'natural',
    style: '',
    format: 'mp3',
    mimeType: 'audio/mpeg',
    durationSec: 1.0,
    buffer: Buffer.from('audio-legacy'),
    source: 'mcp',
    usage,
  });

  function makeHandlersFor(identity: { actor: 'personal_key' | 'service_key'; uid: string; voiceUid?: string }) {
    const scope = mcpHistoryScope(identity);
    return {
      generateSpeech: async () => {
        throw new Error('not called');
      },
      autoDirectScript: async () => {
        throw new Error('not called');
      },
      listCustomVoices: async () => [],
      listRecentSpeech: async (limit: number) => {
        const snap = await store.getBotArchiveSnapshot({
          ownerUid: scope.ownerUid,
          includeLegacy: scope.includeLegacy,
        });
        return snap.records.slice(0, limit).map((r) => ({
          archiveId: r.id,
          createdAt: new Date(r.createdAtMs).toISOString(),
          durationSec: Number(r.durationSec.toFixed(2)),
          format: r.format,
          voiceUsed: r.voiceUsed,
          textPreview: r.textPreview.slice(0, 60),
          sizeBytes: r.fileSizeBytes,
        }));
      },
      getSpeech: async (archiveId: string) => {
        const audio = await store.getBotAudioBuffer(archiveId, scope);
        if (!audio) return null;
        return {
          archiveId,
          audioBase64: audio.buffer.toString('base64'),
          mimeType: audio.mimeType,
          format: audio.format,
          fileSizeBytes: audio.buffer.length,
        };
      },
    };
  }

  const aliceHandlers = makeHandlersFor({ actor: 'personal_key', uid: 'uid-alice' });
  const bobHandlers = makeHandlersFor({ actor: 'personal_key', uid: 'uid-bob' });
  const lineHandlers = makeHandlersFor({ actor: 'service_key', uid: 'uid-owner', voiceUid: 'obo_line_U123' });

  // Alice sees only Alice's record (no Bob, no LINE, no legacy)
  const aliceList = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'list_recent_speech', arguments: {} } },
    aliceHandlers,
  );
  const aliceParsed = JSON.parse(
    (aliceList.body as { result: { content: Array<{ text: string }> } }).result.content[0].text,
  ) as { recordings: Array<{ archiveId: string; textPreview: string }> };
  assert.deepEqual(
    aliceParsed.recordings.map((r) => r.archiveId),
    [recA.id],
  );
  assert.ok(aliceParsed.recordings[0].textPreview.length <= 60);

  // Bob sees only Bob's record
  const bobList = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'list_recent_speech', arguments: {} } },
    bobHandlers,
  );
  const bobParsed = JSON.parse(
    (bobList.body as { result: { content: Array<{ text: string }> } }).result.content[0].text,
  ) as { recordings: Array<{ archiveId: string }> };
  assert.deepEqual(
    bobParsed.recordings.map((r) => r.archiveId),
    [recB.id],
  );

  // Service key sees only its on-behalf-of end user's record (never owner's or other users')
  const lineList = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 52, method: 'tools/call', params: { name: 'list_recent_speech', arguments: {} } },
    lineHandlers,
  );
  const lineParsed = JSON.parse(
    (lineList.body as { result: { content: Array<{ text: string }> } }).result.content[0].text,
  ) as { recordings: Array<{ archiveId: string }> };
  assert.deepEqual(
    lineParsed.recordings.map((r) => r.archiveId),
    [recService.id],
  );

  // Cross-user get_speech: Bob trying to fetch Alice's recording -> "not found or expired" (no leak)
  const bobSteal = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 53, method: 'tools/call', params: { name: 'get_speech', arguments: { archiveId: recA.id } } },
    bobHandlers,
  );
  const bobStealResult = (bobSteal.body as { result: { isError: boolean; content: Array<{ text: string }> } }).result;
  assert.equal(bobStealResult.isError, true);
  assert.match(bobStealResult.content[0].text, /not found or expired/i);
  assert.doesNotMatch(bobStealResult.content[0].text, /alice|owner|permission|forbidden/i);

  // Same-user get_speech: Alice fetches her own recording -> exact audio back
  const aliceGet = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 54, method: 'tools/call', params: { name: 'get_speech', arguments: { archiveId: recA.id } } },
    aliceHandlers,
  );
  const aliceGetResult = (
    aliceGet.body as { result: { isError: boolean; content: Array<{ type: string; data?: string; mimeType?: string }> } }
  ).result;
  assert.equal(aliceGetResult.isError, false);
  assert.equal(aliceGetResult.content[0].type, 'audio');
  assert.equal(Buffer.from(aliceGetResult.content[0].data as string, 'base64').toString(), 'audio-user-a');

  await store.clearAllBotRecords();
});

test('SEC-006: handleMcpJsonRpc rejects batch larger than MAX_MCP_BATCH_SIZE (10) with -32600', async () => {
  let listVoicesCalls = 0;
  const handlers = {
    generateSpeech: async () => {
      throw new Error('unused');
    },
    autoDirectScript: async () => {
      throw new Error('unused');
    },
    listCustomVoices: async () => {
      listVoicesCalls += 1;
      return [];
    },
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
  };

  const batch11 = Array.from({ length: MAX_MCP_BATCH_SIZE + 1 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 1,
    method: 'ping',
  }));
  const res = await handleMcpJsonRpc(batch11, handlers);
  assert.equal(res.status, 400);
  const body = res.body as { error: { code: number; message: string } };
  assert.equal(body.error.code, -32600);
  assert.equal(listVoicesCalls, 0);
});

test('SEC-006: handleMcpJsonRpc bounds total tools/call items per POST batch', async () => {
  let listVoicesCalls = 0;
  const handlers = {
    generateSpeech: async () => {
      throw new Error('unused');
    },
    autoDirectScript: async () => {
      throw new Error('unused');
    },
    listCustomVoices: async () => {
      listVoicesCalls += 1;
      return [];
    },
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
  };

  const tooManyTools = Array.from({ length: MAX_MCP_TOOL_CALLS_PER_POST + 1 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 1,
    method: 'tools/call',
    params: { name: 'list_voices', arguments: {} },
  }));
  const res = await handleMcpJsonRpc(tooManyTools, handlers);
  assert.equal(res.status, 400);
  const body = res.body as { error: { code: number; message: string } };
  assert.equal(body.error.code, -32600);
  assert.equal(listVoicesCalls, 0);
});

test('SEC-006: batch items consume general and paid limiter budget per item while single calls remain unaffected', async () => {
  const generalLimiter = createSlidingWindowLimiter({ windowMs: 60_000, maxRequests: 8 });
  const paidLimiter = createSlidingWindowLimiter({ windowMs: 60_000, maxRequests: 2 });
  const usage = {
    action: 'generate' as const,
    timestamp: 1_000,
    inputTokens: 1,
    outputTokens: 1,
    estimatedCostUsd: 0.001,
    estimatedCostThb: 0.035,
    model: 'gemini-3.8-flash-tts',
  };
  let paidCalls = 0;
  const handlers = {
    generateSpeech: async () => {
      const paidCheck = paidLimiter.check('bot-1', 1_000);
      if (!paidCheck.allowed) {
        throw new Error(`Synthesis rate limit reached. Retry after ${paidCheck.retryAfterSec}s.`);
      }
      paidCalls += 1;
      return {
        archiveId: `bot_test_${paidCalls}`,
        audioBase64: Buffer.from('ok').toString('base64'),
        mimeType: 'audio/mpeg',
        format: 'mp3' as const,
        durationSec: 1,
        fileSizeBytes: 2,
        modelUsed: 'gemini-3.8-flash-tts',
        voiceUsed: 'Zephyr',
        usage,
        reused: false,
      };
    },
    autoDirectScript: async () => {
      throw new Error('unused');
    },
    listCustomVoices: async () => [],
    listRecentSpeech: async () => [],
    getSpeech: async () => null,
  };

  const opts = {
    checkGeneralRateLimit: (cost: number) => generalLimiter.check('bot-1', 1_000, cost),
  };

  // Single call consumes 1 unit (7 remaining)
  const single = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, handlers, opts);
  assert.equal(single.status, 200);

  // Batch of 5 items consumes 5 units (2 remaining)
  const batch5 = Array.from({ length: 5 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 10,
    method: 'ping',
  }));
  const resBatch5 = await handleMcpJsonRpc(batch5, handlers, opts);
  assert.equal(resBatch5.status, 200);
  assert.equal((resBatch5.body as unknown[]).length, 5);

  // Another batch of 3 items exceeds remaining budget of 2 -> 429 with retryAfterSec
  const batch3 = Array.from({ length: 3 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 20,
    method: 'ping',
  }));
  const resBlocked = await handleMcpJsonRpc(batch3, handlers, opts);
  assert.equal(resBlocked.status, 429);
  assert.ok(resBlocked.retryAfterSec && resBlocked.retryAfterSec > 0);
  assert.equal((resBlocked.body as { error: { code: number } }).error.code, -32029);

  // Paid limiter still counts each paid tool call inside a batch
  const paidLimiter2 = createSlidingWindowLimiter({ windowMs: 60_000, maxRequests: 10 });
  const batchPaid = Array.from({ length: 3 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 30,
    method: 'tools/call',
    params: { name: 'generate_speech', arguments: { text: `hello ${i}` } },
  }));
  const resPaid = await handleMcpJsonRpc(batchPaid, handlers, {
    checkGeneralRateLimit: (cost) => paidLimiter2.check('bot-2', 1_000, cost),
  });
  assert.equal(resPaid.status, 200);
  const items = resPaid.body as Array<{ result: { isError: boolean; content: Array<{ text?: string }> } }>;
  assert.equal(items[0].result.isError, false);
  assert.equal(items[1].result.isError, false);
  assert.equal(items[2].result.isError, true);
  assert.match(items[2].result.content[0].text ?? '', /rate limit/i);
  assert.equal(paidCalls, 2);
});
