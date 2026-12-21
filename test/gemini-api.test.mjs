import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGeminiClient, extractText, GeminiApiError } from '../lib/gemini-api.js';
import { inspectFiles } from '../lib/files.js';
import { jsonResponse, makeFetcher } from './helpers.mjs';

test('extractText only collects visible text', () => {
  assert.equal(extractText({
    candidates: [{ content: { parts: [{ text: 'think', thought: true }, { text: 'answer' }] } }],
  }), 'answer');
  assert.equal(extractText({}), '');
});

test('analyze sends text + inline file and returns text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-api-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello world');
    const files = await inspectFiles([{ path: 'note.txt' }], dir);
    const fetchImpl = makeFetcher([
      jsonResponse({
        candidates: [{ content: { parts: [{ text: '模型回答' }] }, finishReason: 'STOP' }],
        usageMetadata: { totalTokenCount: 7 },
      }),
    ]);
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'secret-key',
      fetchImpl,
    });
    const result = await client.analyze({
      model: 'gemini-4-neon',
      prompt: '读它',
      files,
      maxInlineBytes: 1024,
      signal: new AbortController().signal,
    });
    assert.equal(result.text, '模型回答');
    assert.equal(result.finishReason, 'STOP');
    assert.equal(result.usage.totalTokenCount, 7);
    assert.equal(fetchImpl.calls.length, 1);
    const call = fetchImpl.calls[0];
    assert.equal(call.url, 'https://gemini.test/v1beta/models/gemini-4-neon:generateContent');
    assert.equal(call.options.method, 'POST');
    assert.equal(call.options.headers['x-goog-api-key'], 'secret-key');
    assert.equal(call.url.includes('secret-key'), false);
    const body = JSON.parse(call.options.body);
    assert.equal(body.contents[0].role, 'user');
    assert.deepEqual(body.contents[0].parts[0], { text: '读它' });
    assert.deepEqual(body.contents[0].parts[1], {
      inlineData: { mimeType: 'text/plain', data: Buffer.from('hello world').toString('base64') },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('large file uses the Files API and fileData part', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-api-'));
  try {
    await writeFile(join(dir, 'note.txt'), 'hello world');
    const files = await inspectFiles([{ path: 'note.txt' }], dir);
    const fetchImpl = makeFetcher([
      jsonResponse({ file: {} }, 200, { 'x-goog-upload-url': 'https://upload.test/session' }),
      jsonResponse({ file: { name: 'files/abc', uri: 'https://files.test/abc', state: 'ACTIVE', mimeType: 'text/plain' } }),
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
    ]);
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'secret-key',
      fetchImpl,
    });
    const result = await client.analyze({
      model: 'gemini-4-neon',
      prompt: '看这个',
      files,
      maxInlineBytes: 3,
      signal: new AbortController().signal,
    });
    assert.equal(result.text, 'ok');
    assert.equal(fetchImpl.calls.length, 3);
    const [start, upload, generate] = fetchImpl.calls;
    assert.equal(start.url, 'https://gemini.test/upload/v1beta/files');
    assert.equal(start.options.headers['X-Goog-Upload-Protocol'], 'resumable');
    const startBody = JSON.parse(start.options.body);
    assert.equal(startBody.file.display_name, 'note.txt');
    assert.equal(upload.url, 'https://upload.test/session');
    assert.equal(upload.options.method, 'PUT');
    assert.equal(upload.options.headers['X-Goog-Upload-Command'], 'upload, finalize');
    assert.equal(upload.options.headers['x-goog-api-key'], undefined);
    const parts = JSON.parse(generate.options.body).contents[0].parts;
    assert.deepEqual(parts[1], { fileData: { mimeType: 'text/plain', fileUri: 'https://files.test/abc' } });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('generateImage saves inline image bytes to the output directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-gen-'));
  try {
    const png = Buffer.from('fake-png-bytes');
    const fetchImpl = makeFetcher([
      jsonResponse({
        candidates: [{
          content: {
            parts: [
              { text: '说明文字' },
              { inlineData: { mimeType: 'image/png', data: png.toString('base64') } },
            ],
          },
          finishReason: 'STOP',
        }],
      }),
    ]);
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'secret-key',
      fetchImpl,
    });
    const result = await client.generateImage({
      model: 'gemini-nano-banana-3',
      prompt: '画一只狐狸',
      files: [],
      maxInlineBytes: 1024,
      outputDir: dir,
      signal: new AbortController().signal,
    });
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].mimeType, 'image/png');
    assert.equal(result.files[0].bytes, png.length);
    assert.match(result.files[0].path, /image-.*-1\.png$/);
    assert.deepEqual(await readFile(result.files[0].path), png);
    assert.equal(result.text, '说明文字');
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.deepEqual(body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
    assert.equal(fetchImpl.calls[0].url, 'https://gemini.test/v1beta/models/gemini-nano-banana-3:generateContent');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('generateVideo uses the Interactions API and saves inline video', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-video-'));
  try {
    const video = Buffer.from('fake-video-bytes');
    const fetchImpl = makeFetcher([
      jsonResponse({
        id: 'interaction-1',
        status: 'completed',
        steps: [{
          type: 'model_output',
          content: [{ type: 'video', mime_type: 'video/mp4', data: video.toString('base64') }],
        }],
      }),
    ]);
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'secret-key',
      fetchImpl,
    });
    const result = await client.generateVideo({
      model: 'gemini-omni-1.2-flash',
      prompt: '无人机日出',
      files: [],
      maxInlineBytes: 1024,
      outputDir: dir,
      signal: new AbortController().signal,
    });
    assert.equal(fetchImpl.calls.length, 1);
    assert.equal(fetchImpl.calls[0].url, 'https://gemini.test/v1beta/interactions');
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.equal(body.model, 'gemini-omni-1.2-flash');
    assert.deepEqual(body.input, [{ type: 'text', text: '无人机日出' }]);
    assert.deepEqual(body.response_format, { type: 'video' });
    assert.equal(result.files.length, 1);
    assert.match(result.files[0].path, /video-.*\.mp4$/);
    assert.deepEqual(await readFile(result.files[0].path), video);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('generateMusic posts Lyria generateContent and saves audio parts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-music-'));
  try {
    const wav = Buffer.from('fake-audio-bytes');
    const fetchImpl = makeFetcher([
      jsonResponse({
        candidates: [{
          content: { parts: [{ text: '歌词' }, { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } }] },
          finishReason: 'STOP',
        }],
      }),
    ]);
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'secret-key',
      fetchImpl,
    });
    const result = await client.generateMusic({
      model: 'lyria-4',
      prompt: '一段轻音乐',
      files: [],
      maxInlineBytes: 1024,
      outputDir: dir,
      signal: new AbortController().signal,
    });
    assert.equal(fetchImpl.calls[0].url, 'https://gemini.test/v1beta/models/lyria-4:generateContent');
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.equal(body.generationConfig.responseFormat.audio.mimeType, 'AUDIO_WAV');
    assert.equal(result.files.length, 1);
    assert.match(result.files[0].path, /music-.*\.wav$/);
    assert.deepEqual(await readFile(result.files[0].path), wav);
    assert.equal(result.text, '歌词');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('429 maps to RATE_LIMITED and never leaks the key', async () => {
  const fetchImpl = makeFetcher([
    jsonResponse({ error: { message: 'quota exceeded on model' } }, 429),
  ]);
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'secret-key',
    fetchImpl,
  });
  await assert.rejects(
    () => client.analyze({ model: 'gemini-4-neon', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.ok(error instanceof GeminiApiError);
      assert.equal(error.code, 'RATE_LIMITED');
      assert.equal(error.status, 429);
      assert.match(error.message, /quota exceeded/);
      assert.equal(error.message.includes('secret-key'), false);
      return true;
    },
  );
});
