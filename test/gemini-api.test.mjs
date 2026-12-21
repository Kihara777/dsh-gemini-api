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

test('generateImage uses Interactions API, passes image options and saves image bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-gen-'));
  try {
    const png = Buffer.from('fake-png-bytes');
    const fetchImpl = makeFetcher([
      jsonResponse({
        id: 'interaction-image-1',
        status: 'completed',
        steps: [{
          type: 'model_output',
          content: [
            { type: 'text', text: '说明文字' },
            { type: 'image', mime_type: 'image/png', data: png.toString('base64') },
          ],
        }],
        usage: { total_tokens: 20, total_input_tokens: 5, total_output_tokens: 15 },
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
      aspectRatio: '16:9',
      imageSize: '2K',
      background: 'opaque',
    });
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].mimeType, 'image/png');
    assert.equal(result.files[0].bytes, png.length);
    assert.match(result.files[0].path, /image-.*-1\.png$/);
    assert.deepEqual(await readFile(result.files[0].path), png);
    assert.equal(result.text, '说明文字');
    assert.equal(result.finishReason, 'completed');
    assert.equal(result.usage.total_tokens, 20);
    const body = JSON.parse(fetchImpl.calls[0].options.body);
    assert.equal(body.model, 'gemini-nano-banana-3');
    assert.deepEqual(body.input, [{ type: 'text', text: '画一只狐狸' }]);
    assert.deepEqual(body.response_format, {
      type: 'image',
      aspect_ratio: '16:9',
      image_size: '2K',
      background: 'opaque',
    });
    assert.equal(fetchImpl.calls[0].url, 'https://gemini.test/v1beta/interactions');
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

test('429 is retried with backoff up to maxRetries', async () => {
  const fetchImpl = makeFetcher([
    jsonResponse({ error: { message: 'rate limited' } }, 429),
    jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }),
  ]);
  const sleeps = [];
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl,
    sleep: async (ms) => { sleeps.push(ms); },
    retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 100 },
  });
  const result = await client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal });
  assert.equal(result.text, 'ok');
  assert.equal(fetchImpl.calls.length, 2);
  assert.deepEqual(sleeps, [10]);
});

test('402 is not retried and maps to CREDITS_EXHAUSTED', async () => {
  const fetchImpl = makeFetcher([jsonResponse({ error: { message: 'no credits' } }, 402)]);
  let sleeps = 0;
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl,
    sleep: async () => { sleeps += 1; },
    retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 100 },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'CREDITS_EXHAUSTED');
      assert.equal(error.status, 402);
      assert.equal(error.retryable, false);
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(sleeps, 0);
});

test('a 5xx on generation is not retried and maps SERVER_ERROR', async () => {
  const fetchImpl = makeFetcher([jsonResponse({ error: { message: 'boom' } }, 503)]);
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl,
    retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 100 },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'SERVER_ERROR');
      assert.equal(error.status, 503);
      assert.equal(error.retryable, true);
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 1);
});

test('a 5xx on a video poll GET is retried', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-poll-'));
  try {
    const video = Buffer.from('video-bytes');
    const fetchImpl = makeFetcher([
      jsonResponse({ id: 'op-1', status: 'in_progress', steps: [] }),
      jsonResponse({ error: { message: 'temporary' } }, 500),
      jsonResponse({
        id: 'op-1',
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: video.toString('base64') }] }],
      }),
    ]);
    const sleeps = [];
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'k',
      fetchImpl,
      sleep: async (ms) => { sleeps.push(ms); },
      retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 100 },
    });
    const result = await client.generateVideo({
      model: 'gemini-omni-1.2-flash',
      prompt: 'x',
      files: [],
      maxInlineBytes: 10,
      outputDir: dir,
      signal: new AbortController().signal,
    });
    assert.equal(fetchImpl.calls.length, 3);
    assert.equal(result.files[0].bytes, video.length);
    assert.deepEqual(sleeps, [2000, 10]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('network failure maps to NETWORK_ERROR without retry', async () => {
  let calls = 0;
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl: async () => { calls += 1; throw new TypeError('fetch failed'); },
    retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 100 },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'NETWORK_ERROR');
      assert.match(error.message, /fetch failed/);
      return true;
    },
  );
  assert.equal(calls, 1);
});

test('an already-aborted signal maps to ABORTED', async () => {
  const controller = new AbortController();
  controller.abort();
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl: async (_url, options) => {
      if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      throw new Error('should not reach network');
    },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: controller.signal }),
    (error) => {
      assert.equal(error.code, 'ABORTED');
      return true;
    },
  );
});

test('429 retries are bounded by maxRetries', async () => {
  const fetchImpl = makeFetcher([
    jsonResponse({ error: { message: 'rate limited' } }, 429),
    jsonResponse({ error: { message: 'rate limited' } }, 429),
  ]);
  const sleeps = [];
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl,
    sleep: async (ms) => { sleeps.push(ms); },
    retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 100 },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'RATE_LIMITED');
      assert.equal(error.retryable, true);
      return true;
    },
  );
  assert.equal(fetchImpl.calls.length, 2);
  assert.deepEqual(sleeps, [10]);
});

test('aborting during retry backoff stops further attempts', async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({ error: { message: 'rate limited' } }, 429);
  };
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl,
    sleep: async () => {
      controller.abort();
      await new Promise(() => {});
    },
    retry: { maxRetries: 2, baseDelayMs: 10, maxDelayMs: 100 },
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: controller.signal }),
    (error) => {
      assert.equal(error.code, 'ABORTED');
      return true;
    },
  );
  assert.equal(calls, 1);
});

test('error taxonomy maps auth, not-found and bad-request', async () => {
  const cases = [
    [401, 'AUTH'],
    [403, 'AUTH'],
    [404, 'MODEL_NOT_FOUND'],
    [400, 'BAD_REQUEST'],
  ];
  for (const [status, code] of cases) {
    const client = createGeminiClient({
      apiBase: 'https://gemini.test',
      resolveApiKey: async () => 'k',
      fetchImpl: makeFetcher([jsonResponse({ error: { message: 'x' } }, status)]),
    });
    await assert.rejects(
      () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
      (error) => {
        assert.equal(error.code, code);
        assert.equal(error.status, status);
        assert.equal(error.retryable, false);
        return true;
      },
    );
  }
});

test('non-JSON success maps to BAD_RESPONSE', async () => {
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl: makeFetcher([jsonResponse('not json', 200)]),
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'BAD_RESPONSE');
      return true;
    },
  );
});

test('Interactions quota_exceeded maps to QUOTA_EXCEEDED', async () => {
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'k',
    fetchImpl: makeFetcher([jsonResponse({ error: { code: 'quota_exceeded', message: 'quota' } }, 429)]),
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'QUOTA_EXCEEDED');
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test('api key is resolved per request so rotation takes effect without restart', async () => {
  let current = 'key-1';
  const seen = [];
  const fetchImpl = async (_url, options) => {
    seen.push(options.headers['x-goog-api-key']);
    return jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] });
  };
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => current,
    fetchImpl,
  });
  await client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal });
  current = 'key-2';
  await client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal });
  assert.deepEqual(seen, ['key-1', 'key-2']);
});

test('missing credential and auth errors never include the key', async () => {
  let calls = 0;
  const missing = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => '',
    fetchImpl: async () => { calls += 1; throw new Error('should not fetch'); },
  });
  await assert.rejects(
    () => missing.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'MISSING_CREDENTIAL');
      return true;
    },
  );
  assert.equal(calls, 0);
  const client = createGeminiClient({
    apiBase: 'https://gemini.test',
    resolveApiKey: async () => 'super-secret-key',
    fetchImpl: makeFetcher([jsonResponse({ error: { message: 'bad key super-secret-key' } }, 401)]),
  });
  await assert.rejects(
    () => client.analyze({ model: 'm', prompt: 'x', files: [], maxInlineBytes: 10, signal: new AbortController().signal }),
    (error) => {
      assert.equal(error.code, 'AUTH');
      assert.equal(error.message.includes('super-secret-key'), false);
      return true;
    },
  );
});
