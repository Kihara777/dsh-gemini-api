import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generationNote,
  isRecommendedModel,
  modelNote,
  modelStatus,
  pricingNote,
} from '../lib/config.js';
import { choicesForCandidates, formatCatalog, generationOf } from '../lib/models.js';

function chat(id, extra = {}) {
  return {
    id,
    displayName: extra.displayName ?? id,
    description: extra.description ?? '',
    methods: extra.methods ?? ['generateContent'],
    ...extra,
  };
}

test('model descriptions include positioning, price, status and modalities', () => {
  const neon = modelNote('gemini-4-neon');
  assert.match(neon, /编码与 agentic 主力/);
  assert.match(neon, /花销：输入 \$3 \/ 输出 \$15 每百万 token（USD）/);
  assert.match(neon, /状态：当前代/);
  assert.match(neon, /输入：文本\/图像\/音频\/视频\/PDF/);
  assert.match(neon, /适用：analyze \/ delegate/);

  const helium = modelNote('gemini-helium');
  assert.match(helium, /Helium 轻量高速档/);
  assert.match(helium, /接替 Hydrogen 定位/);
  assert.match(helium, /输入 \$1\.50 \/ 输出 \$7\.50 每百万 token/);

  assert.match(modelNote('gemini-4-hydrogen'), /日常任务省钱档/);
  assert.match(modelNote('gemini-4-hydrogen'), /输入 \$1\.50 \/ 输出 \$7\.50/);
  assert.match(modelNote('gemini-4-carbon'), /最强深度推理/);
  assert.match(modelNote('gemini-4-carbon'), /输入 \$4 \/ 输出 \$20/);

  assert.match(modelNote('lyria-4'), /每次 \$0\.10（USD）/);
  const banana = generationNote('gemini-nano-banana-3');
  assert.match(banana, /图像生成/);
  assert.match(banana, /花销：价格未在插件登记，以 Google 官方价目为准/);
  assert.ok(!banana.includes('不适用 analyze'));
});

test('outdated, deprecated, alias, preview and not-applicable models are labeled without inventing prices', () => {
  const old = modelNote('gemini-2.5-flash');
  assert.match(old, /^【过时】/);
  assert.match(old, /状态：旧代（过时）/);
  assert.match(old, /花销：价格未在插件登记，以 Google 官方价目为准/);
  assert.match(old, /输入模态未在插件登记，以 Google 官方为准/);

  assert.match(modelNote('gemini-4-argon'), /^【已弃用·不推荐】/);
  assert.match(modelNote('gemini-4-argon'), /状态：已弃用（不推荐）/);
  assert.match(modelNote('gemini-flash-latest'), /^【滚动别名·不推荐】/);
  assert.match(modelNote('gemini-4-neon-preview'), /^【预览版·不推荐】/);
  assert.match(modelNote('gemini-live-2.5-flash'), /^【不适用 analyze\/delegate】/);
  assert.match(modelNote('gemini-robotics-1'), /机器人/);
  assert.match(modelNote('gemini-2.5-flash-preview-tts'), /转写/);

  // 未登记价格的模型不出现任何编造的美元数字
  assert.equal(pricingNote('gemini-2.5-pro'), '价格未在插件登记，以 Google 官方价目为准');
  assert.doesNotMatch(modelNote('gemini-2.5-pro'), /\$\d/);

  assert.equal(modelStatus('gemini-2.5-flash'), 'outdated');
  assert.equal(modelStatus('gemini-3.8-flash'), 'outdated');
  assert.equal(modelStatus('gemini-4-carbon'), 'current');
  assert.equal(modelStatus('gemini-4-argon'), 'deprecated');
  assert.equal(modelStatus('gemini-flash-latest'), 'alias');
  assert.equal(modelStatus('gemini-4-neon-preview'), 'preview');
  assert.equal(modelStatus('gemini-live-2.5-flash'), 'not-applicable');
  assert.equal(modelStatus('gemini-nano-banana-3'), 'generation');
  assert.equal(isRecommendedModel('gemini-2.5-flash'), false);
  assert.equal(isRecommendedModel('gemini-4-neon'), true);
  assert.equal(generationOf('gemini-helium'), 4);
});

test('formatCatalog groups recommended, outdated and not-applicable models with prices and usage hint', () => {
  const out = formatCatalog([
    chat('gemini-4-neon', { displayName: 'Gemini 4 Neon' }),
    chat('gemini-helium', { displayName: 'Gemini Helium' }),
    chat('gemini-2.5-flash', { displayName: 'Gemini 2.5 Flash', description: '旧代描述', inputTokenLimit: 1048576 }),
    chat('gemini-flash-latest', { displayName: 'Flash Latest' }),
    chat('gemini-4-argon', { displayName: 'Gemini 4 Argon' }),
    chat('gemini-robotics-1', { displayName: 'Gemini Robotics' }),
    chat('gemini-embedding-1', { methods: ['embedContent'] }),
  ]);
  const rec = out.indexOf('## 推荐（当前代');
  const old = out.indexOf('## 较旧（过时');
  const other = out.indexOf('## 不适用于本任务 / 不推荐');
  assert.ok(rec >= 0 && old > rec && other > old, out);

  const recBlock = out.slice(rec, old);
  assert.match(recBlock, /gemini-4-neon/);
  assert.match(recBlock, /花销：输入 \$3 \/ 输出 \$15 每百万 token（USD）/);
  assert.match(recBlock, /gemini-helium/);
  assert.match(recBlock, /花销：输入 \$1\.50 \/ 输出 \$7\.50 每百万 token（USD）/);
  assert.ok(recBlock.indexOf('gemini-4-neon') < recBlock.indexOf('gemini-helium'));
  assert.ok(!recBlock.includes('gemini-2.5-flash'));

  const oldBlock = out.slice(old, other);
  assert.match(oldBlock, /gemini-2.5-flash/);
  assert.match(oldBlock, /【过时】/);
  assert.match(oldBlock, /上下文输入上限 1048576 tokens/);
  assert.ok(!oldBlock.includes('gemini-4-neon'));

  const otherBlock = out.slice(other);
  assert.match(otherBlock, /gemini-flash-latest/);
  assert.match(otherBlock, /【滚动别名·不推荐】/);
  assert.match(otherBlock, /gemini-4-argon/);
  assert.match(otherBlock, /【已弃用·不推荐】/);
  assert.match(otherBlock, /gemini-robotics-1/);
  assert.match(otherBlock, /【不适用 analyze\/delegate】/);

  assert.ok(!out.includes('gemini-embedding-1'));
  assert.match(out, /只把合适的 1–3 个 id 作为 candidates/);
  assert.match(out, /不要把全部模型塞给用户/);
  assert.match(out, /对模型一无所知的用户也能照说明选/);
});

test('choicesForCandidates folds outdated models by default (no candidates)', () => {
  const models = [
    chat('gemini-4-neon', { displayName: 'Gemini 4 Neon' }),
    chat('gemini-2.5-flash', { displayName: 'Gemini 2.5 Flash' }),
    chat('gemini-4-argon', { displayName: 'Gemini 4 Argon' }),
    chat('gemini-flash-latest', { displayName: 'Flash Latest' }),
    chat('gemini-4-neon-preview', { displayName: 'Gemini 4 Neon Preview' }),
  ];
  const picked = choicesForCandidates(models, 'gemini-4-neon', undefined);
  assert.deepEqual(picked.map((p) => p.value), ['gemini-4-neon']);
  assert.match(picked[0].description, /编码与 agentic 主力/);
  assert.match(picked[0].description, /花销：输入 \$3 \/ 输出 \$15 每百万 token/);
});

test('explicit candidates keep outdated models but mark them 过时', () => {
  const models = [
    chat('gemini-4-neon', { displayName: 'Gemini 4 Neon' }),
    chat('gemini-2.5-flash', { displayName: 'Gemini 2.5 Flash' }),
  ];
  const picked = choicesForCandidates(models, 'gemini-4-neon', ['gemini-2.5-flash', 'gemini-4-neon']);
  assert.deepEqual(picked.map((p) => p.value), ['gemini-2.5-flash', 'gemini-4-neon']);
  assert.match(picked[0].description, /^【过时】/);
  assert.match(picked[0].description, /价格未在插件登记，以 Google 官方价目为准/);
  assert.match(picked[1].description, /状态：当前代/);
  assert.match(picked[1].description, /花销：输入 \$3 \/ 输出 \$15 每百万 token/);

  // 实时列表里没有的显式 id 也保留并按其 id 规则标注
  const unknown = choicesForCandidates(models, 'gemini-4-neon', ['gemini-2.0-flash']);
  assert.equal(unknown[0].value, 'gemini-2.0-flash');
  assert.match(unknown[0].description, /^【过时】/);
});
