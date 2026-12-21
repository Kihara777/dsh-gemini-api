import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGeminiClient } from '../lib/gemini-api.js';
import { inspectFiles } from '../lib/files.js';

async function withServer(handler, fn) {
  let base;
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const record = { method: req.method, url: req.url, headers: req.headers, body };
    requests.push(record);
    await handler(req, res, record, base);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn({ base, requests });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('local mock HTTP server: large file upload -> ACTIVE poll -> generateContent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-gemini-mock-'));
  try {
    await writeFile(join(dir, 'big.txt'), Buffer.alloc(1024, 'a'));
    await withServer(async (req, res, record, base) => {
      if (req.method === 'POST' && req.url === '/upload/v1beta/files') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'x-goog-upload-url': `${base}/upload-session`,
        });
        res.end(JSON.stringify({}));
        return;
      }
      if (req.method === 'PUT' && req.url === '/upload-session') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ file: { name: 'files/f1', state: 'PROCESSING' } }));
        return;
      }
      if (req.method === 'GET' && req.url === '/v1beta/files/f1') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          file: { name: 'files/f1', state: 'ACTIVE', uri: `${base}/files-content/f1`, mimeType: 'text/plain' },
        }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1beta/models/gemini-4-neon:generateContent') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'mock-ok' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 2, totalTokenCount: 13 },
        }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    }, async ({ base, requests }) => {
      const files = await inspectFiles([{ path: 'big.txt' }], dir);
      const client = createGeminiClient({
        apiBase: base,
        resolveApiKey: async () => 'mock-key',
        sleep: async () => {},
      });
      const result = await client.analyze({
        model: 'gemini-4-neon',
        prompt: 'read it',
        files,
        maxInlineBytes: 10,
        signal: new AbortController().signal,
      });
      assert.equal(result.text, 'mock-ok');
      assert.equal(result.usage.totalTokenCount, 13);
      assert.deepEqual(
        requests.map((r) => `${r.method} ${r.url}`),
        [
          'POST /upload/v1beta/files',
          'PUT /upload-session',
          'GET /v1beta/files/f1',
          'POST /v1beta/models/gemini-4-neon:generateContent',
        ],
      );
      assert.equal(requests[0].headers['x-goog-api-key'], 'mock-key');
      assert.equal(requests[1].headers['x-goog-api-key'], undefined);
      assert.equal(requests[2].headers['x-goog-api-key'], 'mock-key');
      assert.equal(requests[3].headers['x-goog-api-key'], 'mock-key');
      assert.equal(requests[0].headers['x-goog-upload-protocol'], 'resumable');
      const startBody = JSON.parse(requests[0].body.toString('utf8'));
      assert.equal(startBody.file.display_name, 'big.txt');
      assert.equal(requests[1].body.byteLength, 1024);
      const generateBody = JSON.parse(requests[3].body.toString('utf8'));
      const parts = generateBody.contents[0].parts;
      assert.deepEqual(parts.find((p) => p.fileData !== undefined), {
        fileData: { mimeType: 'text/plain', fileUri: `${base}/files-content/f1` },
      });
      assert.equal(parts.some((p) => p.inlineData !== undefined), false);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('local mock HTTP server: 429 retry then success', async () => {
  let generateCalls = 0;
  await withServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1beta/models/gemini-4-neon:generateContent') {
      generateCalls += 1;
      if (generateCalls === 1) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'slow down' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'after-retry' }] }, finishReason: 'STOP' }] }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  }, async ({ base }) => {
    const sleeps = [];
    const client = createGeminiClient({
      apiBase: base,
      resolveApiKey: async () => 'mock-key',
      sleep: async (ms) => { sleeps.push(ms); },
      retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 100 },
    });
    const result = await client.analyze({
      model: 'gemini-4-neon',
      prompt: 'x',
      files: [],
      maxInlineBytes: 10,
      signal: new AbortController().signal,
    });
    assert.equal(result.text, 'after-retry');
    assert.equal(generateCalls, 2);
    assert.deepEqual(sleeps, [10]);
  });
});

test('local mock HTTP server: non-JSON success maps BAD_RESPONSE', async () => {
  await withServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1beta/models/gemini-4-neon:generateContent') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('not json at all');
      return;
    }
    res.writeHead(404);
    res.end('not found');
  }, async ({ base }) => {
    const client = createGeminiClient({
      apiBase: base,
      resolveApiKey: async () => 'mock-key',
    });
    await assert.rejects(
      () => client.analyze({
        model: 'gemini-4-neon',
        prompt: 'x',
        files: [],
        maxInlineBytes: 10,
        signal: new AbortController().signal,
      }),
      (error) => {
        assert.equal(error.code, 'BAD_RESPONSE');
        return true;
      },
    );
  });
});
