/**
 * Live Gemini model catalog helpers (2026-12-28).
 *
 * 模型备选不再是写死的三四个 id：`gemini_models` 工具从 Gemini API 的
 * /v1beta/models 实时拉取，按「够新」优先排序（代际号；Helium 这类新命名的
 * 轻量档按 Gemini 4 代算），并分成三组：
 *   - 推荐（当前代）：定位 + 花销 + 状态 + 输入模态；
 *   - 较旧（过时，默认折叠）；
 *   - 不适用于本任务 / 不推荐（转写 / live / 机器人 / 滚动别名 / 已弃用 / 预览版）。
 * 主 session 看这份列表按本次任务需求折叠后，只把合适的 1–3 个 id 通过
 * candidates 参数交给确认框（确认框的选项 description 就是特色 + 花销）。
 */
import {
  describeModelById,
  generationOf,
  isRecommendedModel,
  modelLabel,
  modelStatus,
} from './config.js';

export { generationOf };

const TEXT_METHOD = 'generateContent';
// 不是聊天/理解模型的那些（图像/视频/音乐/嵌入族）。按 id 名字挡掉，实时目录里不列。
// 注意：transcribe / live / robotics 这类不一定带 generateContent，若仍出现在列表里，
// 会归到「不适用于本任务」组并明确标注，而不是当成推荐候选。
const NON_TEXT = /(?:embedding|aqa|tts|imagen|veo|lyria|banana|audio|music|image)/i;

/** Whether a listed model is a text/chat model (has generateContent and isn't a media/embedding family). */
export function isChatModel(model) {
  const id = String(model?.id ?? '');
  if (!id.startsWith('gemini-')) return false;
  if (NON_TEXT.test(id)) return false;
  const methods = Array.isArray(model?.methods) ? model.methods : [];
  return methods.length === 0 || methods.includes(TEXT_METHOD);
}

/** 够新 → 同代价低（按已知定价）→ 名字。 */
export function rankModels(models) {
  return [...(models ?? [])]
    .filter(isChatModel)
    .sort((a, b) => generationOf(b.id) - generationOf(a.id)
      || String(a.id).localeCompare(String(b.id)));
}

/** 完整说明（特色 + 花销 + 状态 + 模态）：静态知识表优先，否则用 API description 兜底。 */
export function noteOf(model) {
  return describeModelById(model?.id ?? '', model?.description ?? '');
}

/**
 * 主 session 的初筛：把 candidates 变成确认框选项（带特色 + 花销）；
 * 没有 candidates 时只取「当前代推荐」排名前 N（过时/别名/不推荐默认折叠）。
 * 显式传入的 candidates 若包含过时/不适用模型，仍保留该选项，但在 description 标注。
 */
export function choicesForCandidates(models, preferred, candidates, limit = 8) {
  const ranked = rankModels(models);
  const byId = new Map(ranked.map((m) => [m.id, m]));
  const picked = [];
  const seen = new Set();
  const push = (id) => {
    const key = String(id ?? '').trim();
    if (key === '' || seen.has(key)) return;
    seen.add(key);
    const model = byId.get(key) ?? { id: key, description: '' };
    const label = modelLabel(key);
    picked.push({ value: key, label: label === key ? (model.displayName ?? key) : label, description: noteOf(model) });
  };
  if (Array.isArray(candidates) && candidates.length > 0) {
    for (const c of candidates) push(c);
  } else {
    for (const m of ranked.filter((m) => isRecommendedModel(m.id)).slice(0, limit)) push(m.id);
  }
  push(preferred);
  return picked;
}

function catalogLine(model) {
  const label = modelLabel(model.id) === model.id ? (model.displayName ?? model.id) : modelLabel(model.id);
  const extra = [];
  if (Number.isFinite(model.inputTokenLimit)) extra.push(`上下文输入上限 ${model.inputTokenLimit} tokens`);
  if (Number.isFinite(model.outputTokenLimit)) extra.push(`输出上限 ${model.outputTokenLimit} tokens`);
  const suffix = extra.length > 0 ? `（${extra.join('，')}）` : '';
  return `- ${model.id}（${label}）：${noteOf(model)}${suffix}`;
}

const GROUPS = Object.freeze([
  { key: 'recommended', title: '推荐（当前代，可用于 analyze / delegate）' },
  { key: 'outdated', title: '较旧（过时，默认折叠——除非任务明确需要旧模型，否则不要传给用户）' },
  { key: 'other', title: '不适用于本任务 / 不推荐（默认折叠，不要作为 candidates）' },
]);

const CATALOG_USAGE = '用法：先按本次任务需求折叠掉「过时」（旧代 / 滚动别名 / 已弃用）与「不能满足本次需求」'
  + '（模态不支持、上下文不够、价格超预算、不适用本任务）的模型，只把合适的 1–3 个 id 作为 candidates 传给 '
  + 'gemini_analyze / gemini_delegate——不要把全部模型塞给用户。'
  + '确认框的每个选项都带特色与花销（含价格），对模型一无所知的用户也能照说明选。';

/** gemini_models 工具的文字输出：按状态分组，便于主 session 初筛。 */
export function formatCatalog(models) {
  const ranked = rankModels(models);
  if (ranked.length === 0) return '（实时模型列表里没有可用的文本模型）';
  const buckets = new Map(GROUPS.map((g) => [g.key, []]));
  for (const m of ranked) {
    const status = modelStatus(m.id);
    const bucket = status === 'current' ? 'recommended' : status === 'outdated' ? 'outdated' : 'other';
    buckets.get(bucket).push(catalogLine(m));
  }
  const lines = ['Gemini 实时模型列表（分组；组内按代际够新、再按名字）：'];
  for (const group of GROUPS) {
    const items = buckets.get(group.key);
    if (items.length === 0) continue;
    lines.push('', `## ${group.title}`, ...items);
  }
  if (buckets.get('recommended').length === 0) {
    lines.push('', '（实时列表里没有当前代推荐模型；本次请谨慎选择或改用默认模型）');
  }
  lines.push('', CATALOG_USAGE);
  return lines.join('\n');
}
