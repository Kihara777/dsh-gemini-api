/**
 * Configuration defaults and normalization for dsh-gemini-api.
 * Dependency-free so the tests can run without the DSH runtime.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Static model knowledge base (checked 2026-12-28).
 *
 * 定位、状态、输入模态与是否适用于 analyze / delegate。
 * 价格不写在这里：一律读 DEFAULT_PRICING（插件登记价）；未登记的模型显示
 * 「价格未在插件登记，以 Google 官方价目为准」，不编造数字。
 * 官方价目：https://ai.google.dev/gemini-api/docs/pricing （2026-12-28 检索）。
 * 定位与模态来自本仓库既有文档（README「多模态边界」/ SKILL「模型」）。
 *
 * status: current（当前代推荐）/ outdated（旧代，过时）/ deprecated（已弃用）/
 *         alias（滚动别名）/ preview（当前代预览版）/ generation（生成模型）/
 *         not-applicable（不适用于 analyze/delegate，如转写、live、机器人）。
 */
export const MODEL_PROFILES = Object.freeze({
  'gemini-4-neon': Object.freeze({
    label: 'Gemini 4 Neon',
    position: '编码与 agentic 主力：写代码、调用工具、多步骤任务，速度快',
    status: 'current',
    modalities: ['文本', '图像', '音频', '视频', 'PDF'],
    usableFor: ['analyze', 'delegate'],
  }),
  'gemini-4-hydrogen': Object.freeze({
    label: 'Gemini 4 Hydrogen',
    position: '日常任务省钱档：总结、问答、一般多模态理解，花销更低',
    status: 'current',
    modalities: ['文本', '图像', '音频', '视频', 'PDF'],
    usableFor: ['analyze', 'delegate'],
  }),
  'gemini-helium': Object.freeze({
    label: 'Gemini Helium',
    position: 'Helium 轻量高速档：快速、便宜，2026-12 起接替 Hydrogen 定位',
    status: 'current',
    modalities: ['文本', '图像', '音频', '视频', 'PDF'],
    usableFor: ['analyze', 'delegate'],
  }),
  'gemini-4-carbon': Object.freeze({
    label: 'Gemini 4 Carbon',
    position: '最强深度推理：最难的分析与规划任务，最贵',
    status: 'current',
    modalities: ['文本', '图像', '音频', '视频', 'PDF'],
    usableFor: ['analyze', 'delegate'],
  }),
  'gemini-4-argon': Object.freeze({
    label: 'Gemini 4 Argon',
    position: '已弃用的 Gemini 4 旧旗舰——不要选（改用 Neon / Hydrogen / Helium / Carbon）',
    status: 'deprecated',
    modalities: ['文本', '图像', '音频', '视频', 'PDF'],
    usableFor: [],
  }),
  'gemini-nano-banana-3': Object.freeze({
    label: 'Nano Banana 3',
    position: '图像生成：按文字或参考图生成/编辑图像（用 gemini_generate kind=image）',
    status: 'generation',
    modalities: ['文本 + 图像输入 → 图像'],
    usableFor: ['image'],
  }),
  'gemini-omni-1.2-flash': Object.freeze({
    label: 'Gemini Omni 1.2 Flash',
    position: '视频生成：按文字或参考图生成带原生音频的视频（用 gemini_generate kind=video）',
    status: 'generation',
    modalities: ['文本 + 图像输入 → 视频'],
    usableFor: ['video'],
  }),
  'lyria-4': Object.freeze({
    label: 'Lyria 4',
    position: '音乐生成：按文字描述生成音乐（用 gemini_generate kind=music）',
    status: 'generation',
    modalities: ['文本 → 音频'],
    usableFor: ['music'],
    priceUnit: '每次',
  }),
});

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

export const DEFAULT_PRICING = Object.freeze({
  'gemini-4-neon': Object.freeze({ inputPerMillionUsd: 3, outputPerMillionUsd: 15 }),
  'gemini-4-hydrogen': Object.freeze({ inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5 }),
  'gemini-helium': Object.freeze({ inputPerMillionUsd: 1.5, outputPerMillionUsd: 7.5 }),
  'gemini-4-carbon': Object.freeze({ inputPerMillionUsd: 4, outputPerMillionUsd: 20 }),
  'lyria-4': Object.freeze({ perRequestUsd: 0.1 }),
});

const ROLLING_ALIAS = /(?:^|[-_.])latest$/i;
const PREVIEW_RE = /preview/i;
// 不适用于通用分析/委派的家族：嵌入、语音合成、转写、实时会话、机器人、计算机操作，
// 以及图像/视频/音乐生成族（生成请走 gemini_generate）。
const NON_ANALYZE = /(?:embedding|aqa|tts|transcribe|live|robotics|computer[-_]?use|imagen|veo|lyria|banana|audio|music|image)/i;

/** 代际号：gemini-4-neon → 4；gemini-2.5-flash → 2.5；gemini-helium → 4（2026-12 接替 Hydrogen 的轻量档）。 */
export function generationOf(id) {
  const text = String(id ?? '');
  const m = /^gemini-(\d+(?:\.\d+)?)/i.exec(text);
  if (m !== null) return Number(m[1]);
  if (/helium/i.test(text)) return 4;
  return 0;
}

/**
 * 模型状态：current（当前代推荐）/ outdated（旧代，过时）/ deprecated（已弃用）/
 * alias（滚动别名）/ preview（当前代预览版）/ generation（生成模型）/
 * not-applicable（不适用于 analyze/delegate）。
 */
export function modelStatus(id) {
  const key = String(id ?? '').trim();
  const profile = MODEL_PROFILES[key];
  if (profile) return profile.status;
  if (NON_ANALYZE.test(key)) return 'not-applicable';
  if (ROLLING_ALIAS.test(key)) return 'alias';
  if (generationOf(key) >= 4) return PREVIEW_RE.test(key) ? 'preview' : 'current';
  return 'outdated';
}

/** 是否属于默认展示的「当前代推荐」模型。 */
export function isRecommendedModel(id) {
  return modelStatus(id) === 'current';
}

function usdAmount(value) {
  return `$${Number.isInteger(value) ? String(value) : value.toFixed(2)}`;
}

/** 花销文字：读 DEFAULT_PRICING；未登记不编造。 */
export function pricingNote(id) {
  const key = String(id ?? '').trim();
  const price = DEFAULT_PRICING[key];
  if (price && Number.isFinite(price.inputPerMillionUsd) && Number.isFinite(price.outputPerMillionUsd)) {
    return `输入 ${usdAmount(price.inputPerMillionUsd)} / 输出 ${usdAmount(price.outputPerMillionUsd)} 每百万 token（USD）`;
  }
  if (price && Number.isFinite(price.perRequestUsd)) {
    const unit = MODEL_PROFILES[key]?.priceUnit ?? '每次';
    return `${unit} ${usdAmount(price.perRequestUsd)}（USD）`;
  }
  return '价格未在插件登记，以 Google 官方价目为准';
}

const STATUS_NOTE = Object.freeze({
  current: '当前代',
  outdated: '旧代（过时）',
  deprecated: '已弃用（不推荐）',
  alias: '滚动别名（不推荐）',
  preview: '预览版（不推荐）',
  generation: '生成模型（不适用于 analyze / delegate）',
  'not-applicable': '不适用于 analyze / delegate（转写 / live / 机器人 / 嵌入 / 生成类）',
});

const STATUS_PREFIX = Object.freeze({
  outdated: '【过时】',
  deprecated: '【已弃用·不推荐】',
  alias: '【滚动别名·不推荐】',
  preview: '【预览版·不推荐】',
  generation: '【不适用 analyze/delegate】',
  'not-applicable': '【不适用 analyze/delegate】',
});

const DEFAULT_POSITION = Object.freeze({
  current: '当前代模型（具体能力以 Google 官方说明为准）',
  outdated: '旧代模型（具体能力以 Google 官方说明为准）',
  deprecated: '已弃用的模型',
  alias: '滚动别名：指向最新版本，不稳定，不推荐固定使用',
  preview: '预览版模型（可能变更或下线）',
  generation: '生成类模型（不适用于 analyze / delegate）',
  'not-applicable': '不适用于通用分析 / 委派（转写 / live / 机器人 / 嵌入 / 生成类）',
});

function descriptionSnippet(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

/**
 * 一个模型的完整说明：特色 + 花销 + 状态 + 输入模态（+ 是否适用 analyze/delegate）。
 * API description 只作为定位文字的兜底；状态与价格永远来自静态规则表，不因 API 文案改变。
 */
export function describeModelById(id, apiDescription = '') {
  const key = String(id ?? '').trim();
  const profile = MODEL_PROFILES[key];
  const status = modelStatus(key);
  const position = profile?.position
    || descriptionSnippet(apiDescription)
    || DEFAULT_POSITION[status]
    || '能力未在插件登记，以 Google 官方说明为准';
  const parts = [
    `${STATUS_PREFIX[status] ?? ''}${position}`,
    `花销：${pricingNote(key)}`,
    `状态：${STATUS_NOTE[status] ?? status}`,
  ];
  if (profile?.modalities?.length) parts.push(`输入：${profile.modalities.join('/')}`);
  else parts.push('输入模态未在插件登记，以 Google 官方为准');
  if (status === 'current' && profile?.usableFor?.length) parts.push(`适用：${profile.usableFor.join(' / ')}`);
  return parts.join('；');
}

export const MODEL_CHOICES = Object.freeze(
  ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-4-carbon'].map((id) => Object.freeze({
    id,
    label: MODEL_PROFILES[id].label,
    note: describeModelById(id),
  })),
);

export const DEFAULT_BUDGET = Object.freeze({
  enabled: false,
  maxCallsPerDay: 0,
  maxEstimatedUsdPerDay: 0,
  maxEstimatedUsdPerCall: 0,
});

export const DEFAULTS = Object.freeze({
  enabled: true,
  provider: 'google',
  apiKeyEnv: 'GOOGLE_API_KEY',
  apiBase: 'https://generativelanguage.googleapis.com',
  defaultModel: 'gemini-4-neon',
  allowedModels: ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-4-carbon'],
  models: DEFAULT_MODELS,
  maxInlineBytes: 18 * 1024 * 1024,
  outputDir: 'gemini-output',
  timeouts: DEFAULT_TIMEOUTS,
});

function nonEmptyString(value, fallback) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write');

/**
 * Whether one parsed config value is a live Volatile reference (Cordis config).
 * @param value - any parsed config value.
 * @returns true for a reference carrying the shared volatile write symbol.
 */
export function isVolatileValue(value) {
  return typeof value === 'object' && value !== null && VOLATILE_WRITE in value;
}

/**
 * Read live Volatile references into plain values, recursively.
 * Plain values pass through unchanged, so this also serves config objects
 * without any volatile field.
 * @param value - parsed config (possibly holding Volatile references).
 * @returns a detached plain snapshot.
 */
export function unwrapConfig(value) {
  if (isVolatileValue(value)) return unwrapConfig(value.get());
  if (Array.isArray(value)) return value.map(unwrapConfig);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, unwrapConfig(child)]));
  }
  return value;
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

function nonNegativeNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function normalizePricing(raw) {
  const out = {};
  for (const [model, price] of Object.entries(DEFAULT_PRICING)) out[model] = { ...price };
  if (!raw || typeof raw !== 'object') return out;
  for (const [model, price] of Object.entries(raw)) {
    if (typeof model !== 'string' || model.trim() === '' || !price || typeof price !== 'object') continue;
    const current = out[model.trim()] ?? {};
    for (const key of ['inputPerMillionUsd', 'outputPerMillionUsd', 'perRequestUsd']) {
      if (typeof price[key] === 'number' && Number.isFinite(price[key]) && price[key] >= 0) {
        current[key] = price[key];
      }
    }
    out[model.trim()] = current;
  }
  return out;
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
  const budgetIn = input.budget && typeof input.budget === 'object' ? input.budget : {};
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
    budget: {
      enabled: budgetIn.enabled === true,
      maxCallsPerDay: nonNegativeInteger(budgetIn.maxCallsPerDay, DEFAULT_BUDGET.maxCallsPerDay),
      maxEstimatedUsdPerDay: nonNegativeNumber(budgetIn.maxEstimatedUsdPerDay, DEFAULT_BUDGET.maxEstimatedUsdPerDay),
      maxEstimatedUsdPerCall: nonNegativeNumber(budgetIn.maxEstimatedUsdPerCall, DEFAULT_BUDGET.maxEstimatedUsdPerCall),
      pricing: normalizePricing(budgetIn.pricing),
    },
  };
}

/** User-facing label for a model id; unknown ids are shown verbatim. */
export function modelLabel(id) {
  return MODEL_PROFILES[id]?.label ?? MODEL_CHOICES.find((m) => m.id === id)?.label ?? id;
}

export function modelNote(id) {
  return describeModelById(id);
}

/** 生成模型在生成确认框里的说明（定位 + 花销，不带上 analyze/delegate 的状态标签）。 */
export function generationNote(id) {
  const profile = MODEL_PROFILES[String(id ?? '').trim()];
  const position = profile?.position ?? '生成模型（具体能力以 Google 官方说明为准）';
  return `${position}；花销：${pricingNote(id)}`;
}

export function isAllowedAnalyzeModel(config, id) {
  return config.allowedModels.includes(id);
}
