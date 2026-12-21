/**
 * Configuration defaults and normalization for dsh-gemini-api.
 * Dependency-free so the tests can run without the DSH runtime.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

export const MODEL_CHOICES = Object.freeze([
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    note: '编码与 agentic 主力，速度快（$3/$15 每百万 token）',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    note: '日常任务省钱档（$1.50/$7.50 每百万 token）',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    note: '最强深度推理，最贵（$4/$20 每百万 token）',
  },
]);

export const DEFAULT_MODELS = Object.freeze({
  analyze: 'gemini-4-neon',
  delegate: 'gemini-4-neon',
  image: 'gemini-nano-banana-3',
  video: 'gemini-omni-1.2-flash',
  music: 'lyria-4',
});

export const DEFAULT_TIMEOUTS = Object.freeze({
  analyze: 300_000,
  generate: 1_200_000,
  delegate: 900_000,
});

export const DEFAULT_RETRY = Object.freeze({
  maxRetries: 2,
  baseDelayMs: 1000,
  maxDelayMs: 15000,
});

export const DEFAULTS = Object.freeze({
  enabled: true,
  provider: 'google',
  apiKeyEnv: 'GOOGLE_API_KEY',
  apiBase: 'https://generativelanguage.googleapis.com',
  defaultModel: 'gemini-4-neon',
  allowedModels: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-carbon'],
  models: DEFAULT_MODELS,
  maxInlineBytes: 18 * 1024 * 1024,
  outputDir: 'gemini-output',
  timeouts: DEFAULT_TIMEOUTS,
});

function nonEmptyString(value, fallback) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function defaultUsageLog() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  return join(home, 'gemini-api', 'usage.jsonl');
}

function resolveUsageLog(value) {
  if (value === false || value === null) return null;
  return nonEmptyString(value, defaultUsageLog());
}

function positiveNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeInteger(value, fallback) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function stringList(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > 0 ? out : [...fallback];
}

/** Normalize the raw plugin config; never mutates the input. */
export function resolveConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const modelsIn = input.models && typeof input.models === 'object' ? input.models : {};
  const timeoutsIn = input.timeouts && typeof input.timeouts === 'object' ? input.timeouts : {};
  const retryIn = input.retry && typeof input.retry === 'object' ? input.retry : {};
  const defaultModel = nonEmptyString(input.defaultModel, DEFAULTS.defaultModel);
  const allowedModels = stringList(input.allowedModels, DEFAULTS.allowedModels);
  if (!allowedModels.includes(defaultModel)) allowedModels.unshift(defaultModel);
  return {
    enabled: input.enabled !== false,
    provider: nonEmptyString(input.provider, DEFAULTS.provider),
    apiKeyEnv: nonEmptyString(input.apiKeyEnv, DEFAULTS.apiKeyEnv),
    apiBase: nonEmptyString(input.apiBase, DEFAULTS.apiBase).replace(/\/+$/, ''),
    defaultModel,
    allowedModels,
    models: {
      analyze: nonEmptyString(modelsIn.analyze, defaultModel),
      delegate: nonEmptyString(modelsIn.delegate, defaultModel),
      image: nonEmptyString(modelsIn.image, DEFAULT_MODELS.image),
      video: nonEmptyString(modelsIn.video, DEFAULT_MODELS.video),
      music: nonEmptyString(modelsIn.music, DEFAULT_MODELS.music),
    },
    maxInlineBytes: positiveNumber(input.maxInlineBytes, DEFAULTS.maxInlineBytes),
    outputDir: nonEmptyString(input.outputDir, DEFAULTS.outputDir),
    usageLog: resolveUsageLog(input.usageLog),
    timeouts: {
      analyze: positiveNumber(timeoutsIn.analyze, DEFAULT_TIMEOUTS.analyze),
      generate: positiveNumber(timeoutsIn.generate, DEFAULT_TIMEOUTS.generate),
      delegate: positiveNumber(timeoutsIn.delegate, DEFAULT_TIMEOUTS.delegate),
    },
    retry: {
      maxRetries: nonNegativeInteger(retryIn.maxRetries, DEFAULT_RETRY.maxRetries),
      baseDelayMs: positiveNumber(retryIn.baseDelayMs, DEFAULT_RETRY.baseDelayMs),
      maxDelayMs: positiveNumber(retryIn.maxDelayMs, DEFAULT_RETRY.maxDelayMs),
    },
  };
}

/** User-facing label for a model id; unknown ids are shown verbatim. */
export function modelLabel(id) {
  return MODEL_CHOICES.find((m) => m.id === id)?.label ?? id;
}

export function modelNote(id) {
  return MODEL_CHOICES.find((m) => m.id === id)?.note;
}

export function isAllowedAnalyzeModel(config, id) {
  return config.allowedModels.includes(id);
}
