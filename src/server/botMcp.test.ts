import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpJsonRpc, MCP_TOOLS, validateBotSpeakPayload } from './botMcp.ts';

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
      directorNotes: 'Warm tone',
      segments: [
        {
          speaker: 'A' as const,
          text: 'Hello',
          emotion: 'warm',
          customStyle: 'soft',
          speed: 1.0,
          pauseAfterMs: 300,
        },
      ],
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
    autoDirectScript: async (input: { forceNew: boolean }) => {
      directForceNew = input.forceNew;
      return { directorNotes: '', segments: [], usage };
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
