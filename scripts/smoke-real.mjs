#!/usr/bin/env node
// Manual real API smoke test. Not part of CI (it costs money and needs a live key).
// Usage:
//   GOOGLE_API_KEY=... node scripts/smoke-real.mjs            # text analyze only
//   GOOGLE_API_KEY=... node scripts/smoke-real.mjs --image    # + image
//   GOOGLE_API_KEY=... node scripts/smoke-real.mjs --all      # analyze + image + video + music
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createGeminiClient } from '../lib/gemini-api.js';

const apiKey = process.env.GOOGLE_API_KEY;
if (typeof apiKey !== 'string' || apiKey.trim() === '') {
  console.error('GOOGLE_API_KEY is required in the environment (read it from DSH credentials; never paste it into logs).');
  process.exit(2);
}
const flags = new Set(process.argv.slice(2));
const all = flags.has('--all');
const outDir = resolve(process.cwd(), 'gemini-smoke');

const client = createGeminiClient({
  apiBase: process.env.GEMINI_API_BASE ?? 'https://generativelanguage.googleapis.com',
  resolveApiKey: async () => apiKey,
  retry: { maxRetries: 1, baseDelayMs: 500, maxDelayMs: 2000 },
});

function timeout(ms) {
  return AbortSignal.timeout(ms);
}

async function step(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    console.log(`OK ${name} (${Date.now() - started}ms) ${detail ?? ''}`.trim());
  } catch (error) {
    console.error(`FAIL ${name} (${Date.now() - started}ms):`, error?.code ?? error?.name, String(error?.message ?? error).slice(0, 500));
    process.exitCode = 1;
  }
}

console.log(`smoke: models=gemini-4-neon${flags.has('--image') || all ? ',gemini-nano-banana-3' : ''}${flags.has('--video') || all ? ',gemini-omni-1.2-flash' : ''}${flags.has('--music') || all ? ',lyria-4' : ''}`);

await step('analyze', async () => {
  const result = await client.analyze({
    model: 'gemini-4-neon',
    prompt: 'Reply with exactly: SMOKE-OK',
    files: [],
    maxInlineBytes: 18 * 1024 * 1024,
    signal: timeout(60_000),
  });
  if (!result.text.includes('SMOKE-OK')) throw new Error(`unexpected text: ${result.text.slice(0, 120)}`);
  return `finish=${result.finishReason ?? 'unknown'} usage=${JSON.stringify({ prompt: result.usage?.promptTokenCount, output: result.usage?.candidatesTokenCount })}`;
});

if (flags.has('--image') || all) {
  await step('image', async () => {
    const result = await client.generateImage({
      model: 'gemini-nano-banana-3',
      prompt: 'A flat orange circle on a cream background, minimal poster, no text.',
      files: [],
      maxInlineBytes: 18 * 1024 * 1024,
      outputDir: outDir,
      aspectRatio: '16:9',
      imageSize: '1K',
      signal: timeout(180_000),
    });
    return result.files.map((f) => `${f.path} (${f.bytes}B)`).join(' ');
  });
}

if (flags.has('--video') || all) {
  await step('video', async () => {
    const result = await client.generateVideo({
      model: 'gemini-omni-1.2-flash',
      prompt: 'A slow push-in on a bright orange against a soft cream backdrop, 4 seconds, no text.',
      files: [],
      maxInlineBytes: 18 * 1024 * 1024,
      outputDir: outDir,
      duration: '4s',
      resolution: '720p',
      aspectRatio: '16:9',
      signal: timeout(420_000),
    });
    return result.files.map((f) => `${f.path} (${f.bytes}B)`).join(' ');
  });
}

if (flags.has('--music') || all) {
  await step('music', async () => {
    const result = await client.generateMusic({
      model: 'lyria-4',
      prompt: '45 seconds of warm 1980s Miami synth-pop instrumental, sunny and playful, no vocals.',
      files: [],
      maxInlineBytes: 18 * 1024 * 1024,
      outputDir: outDir,
      signal: timeout(300_000),
    });
    return result.files.map((f) => `${f.path} (${f.bytes}B)`).join(' ');
  });
}

if (process.exitCode) process.exit(process.exitCode);
