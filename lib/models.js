/**
 * Live Gemini model catalog helpers (2026-12-28).
 *
 * 模型备选不再是写死的三四个 id：`gemini_models` 工具从 Gemini API 的
 * /v1beta/models 实时拉取，按「够新」优先排序（代际号；Helium 这类新命名的
 * 轻量档按 Gemini 4 代算），同代内按价格从低到高，再按 id 排。
 * 主 session 看这份列表做「初筛」，把它挑出的 id 列表通过 candidates 参数交给
 * 确认框（确认框的选项 description 就是擅长说明）。
 */
import { modelLabel, modelNote } from './config.js';

const TEXT_METHOD = 'generateContent';
// 不是聊天/理解模型的那些（图像/视频/音乐/嵌入族）。按 id 名字挡掉。
const NON_TEXT = /(?:embedding|aqa|tts|imagen|veo|lyria|banana|audio|music|image)/i;

/** 代际号：gemini-4-neon → 4；gemini-2.5-flash → 2.5；gemini-helium → 4（2026-12 接替 Hydrogen 的轻量档）。 */
export function generationOf(id) {
  const text = String(id ?? '');
  const m = /^gemini-(\d+(?:\.\d+)?)/i.exec(text);
  if (m !== null) return Number(m[1]);
  if (/helium/i.test(text)) return 4;
  return 0;
}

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

/** 擅长说明：已知模型的静态说明，否则用 API description（截断）。 */
export function noteOf(model) {
  const known = modelNote(model?.id ?? '');
  if (typeof known === 'string' && known !== '') return known;
  const description = String(model?.description ?? '').replace(/\s+/g, ' ').trim();
  return description.length > 120 ? `${description.slice(0, 117)}…` : description;
}

/** 主 session 的初筛：把 candidates 变成确认框选项（带擅长说明）；没有 candidates 时取排名前 N。 */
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
    for (const m of ranked.slice(0, limit)) push(m.id);
  }
  push(preferred);
  return picked;
}

/** gemini_models 工具的文字输出。 */
export function formatCatalog(models) {
  const ranked = rankModels(models);
  if (ranked.length === 0) return '（实时模型列表里没有可用的文本模型）';
  const lines = [
    'Gemini 实时模型列表（按「够新」排序；同代按名字）：',
    '',
  ];
  for (const m of ranked) {
    const note = noteOf(m);
    lines.push(`- ${m.id}（${modelLabel(m.id) === m.id ? (m.displayName ?? m.id) : modelLabel(m.id)}）${note === '' ? '' : `：${note}`}`);
  }
  lines.push('');
  lines.push('用法：把初筛后的 id 列表作为 candidates 传给 gemini_analyze / gemini_delegate；确认框会把每个 id 的擅长说明一起列出来。');
  return lines.join('\n');
}
