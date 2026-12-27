import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConfig, modelLabel, isVolatileValue, unwrapConfig } from '../lib/config.js';

test('defaults are usable', () => {
  const cfg = resolveConfig();
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.provider, 'google');
  assert.equal(cfg.apiKeyEnv, 'GOOGLE_API_KEY');
  assert.equal(cfg.defaultModel, 'gemini-4-neon');
  assert.deepEqual(cfg.allowedModels, ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-4-carbon']);
  assert.equal(cfg.models.image, 'gemini-nano-banana-3');
  assert.equal(cfg.maxInlineBytes, 18 * 1024 * 1024);
  assert.equal(cfg.outputDir, 'gemini-output');
});

test('enabled: false is preserved', () => {
  assert.equal(resolveConfig({ enabled: false }).enabled, false);
  assert.equal(resolveConfig({ enabled: true }).enabled, true);
});

test('allowedModels is sanitized and keeps the default', () => {
  const cfg = resolveConfig({ allowedModels: ['gemini-4-hydrogen', ' ', 'gemini-4-hydrogen'], defaultModel: 'gemini-4-neon' });
  assert.deepEqual(cfg.allowedModels, ['gemini-4-neon', 'gemini-4-hydrogen']);
});

test('unknown model ids keep themselves as labels', () => {
  assert.equal(modelLabel('gemini-4-neon'), 'Gemini 4 Neon');
  assert.equal(modelLabel('some-new-model'), 'some-new-model');
});

test('unwrapConfig reads Cordis Volatile references (live settings) into plain values', () => {
  const write = Symbol.for('cosmokit.volatile.write');
  const volatile = value => ({ get: () => value, [write]: () => {} });
  const raw = {
    enabled: true,
    apiKeyEnv: volatile('MY_GOOGLE_KEY'),
    models: volatile({ analyze: 'gemini-4-carbon' }),
    budget: volatile({ enabled: true, maxCallsPerDay: 5 }),
  };
  assert.equal(isVolatileValue(raw.apiKeyEnv), true);
  assert.equal(isVolatileValue(raw.enabled), false);
  const plain = unwrapConfig(raw);
  assert.equal(plain.apiKeyEnv, 'MY_GOOGLE_KEY');
  assert.deepEqual(plain.models, { analyze: 'gemini-4-carbon' });
  assert.equal(plain.budget.maxCallsPerDay, 5);
  const resolved = resolveConfig(plain);
  assert.equal(resolved.apiKeyEnv, 'MY_GOOGLE_KEY');
  assert.equal(resolved.models.analyze, 'gemini-4-carbon');
  assert.equal(resolved.budget.enabled, true);
});

test('unwrapConfig passes plain configs through unchanged', () => {
  const plain = { apiBase: 'https://example.test', models: { analyze: 'm' } };
  assert.deepEqual(unwrapConfig(plain), plain);
});

test('apiBase is trimmed and invalid numbers fall back', () => {
  const cfg = resolveConfig({ apiBase: 'https://example.test///', maxInlineBytes: -1, timeouts: { analyze: 0 } });
  assert.equal(cfg.apiBase, 'https://example.test');
  assert.equal(cfg.maxInlineBytes, 18 * 1024 * 1024);
  assert.equal(cfg.timeouts.analyze, 300_000);
});

test('retry and usageLog defaults and overrides', () => {
  const cfg = resolveConfig();
  assert.deepEqual(cfg.retry, { maxRetries: 2, baseDelayMs: 1000, maxDelayMs: 15000 });
  assert.match(cfg.usageLog, /gemini-api[\\/]usage\.jsonl$/);
  assert.equal(resolveConfig({ usageLog: false }).usageLog, null);
  const custom = resolveConfig({
    retry: { maxRetries: 0, baseDelayMs: 5, maxDelayMs: 50 },
    usageLog: '/tmp/u.jsonl',
  });
  assert.deepEqual(custom.retry, { maxRetries: 0, baseDelayMs: 5, maxDelayMs: 50 });
  assert.equal(custom.usageLog, '/tmp/u.jsonl');
});

test('budget defaults, pricing merge and validation', () => {
  const cfg = resolveConfig();
  assert.equal(cfg.budget.enabled, false);
  assert.equal(cfg.budget.maxCallsPerDay, 0);
  assert.equal(cfg.budget.maxEstimatedUsdPerDay, 0);
  assert.equal(cfg.budget.maxEstimatedUsdPerCall, 0);
  assert.equal(cfg.budget.pricing['gemini-4-neon'].inputPerMillionUsd, 3);
  assert.equal(cfg.budget.pricing['lyria-4'].perRequestUsd, 0.1);
  const custom = resolveConfig({
    budget: {
      enabled: true,
      maxCallsPerDay: 4,
      maxEstimatedUsdPerDay: 2.5,
      maxEstimatedUsdPerCall: 0.2,
      pricing: {
        'gemini-4-neon': { inputPerMillionUsd: 1, outputPerMillionUsd: -1 },
        'gemini-nano-banana-3': { perRequestUsd: 0.07 },
      },
    },
  });
  assert.equal(custom.budget.enabled, true);
  assert.equal(custom.budget.maxCallsPerDay, 4);
  assert.equal(custom.budget.maxEstimatedUsdPerDay, 2.5);
  assert.equal(custom.budget.maxEstimatedUsdPerCall, 0.2);
  assert.equal(custom.budget.pricing['gemini-4-neon'].inputPerMillionUsd, 1);
  assert.equal(custom.budget.pricing['gemini-4-neon'].outputPerMillionUsd, 15);
  assert.equal(custom.budget.pricing['gemini-nano-banana-3'].perRequestUsd, 0.07);
});
