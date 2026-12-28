import { randomUUID } from 'node:crypto';
import { resolve as resolvePath } from 'node:path';
import { createGeminiClient } from './gemini-api.js';
import { inspectFiles } from './files.js';
import { agentChoice, buildConsentQuestion, interpretConsent } from './consent.js';
import { buildDelegatePrompt, extractTextBlocks, isSubagentAgent } from './subagent.js';
import { generationNote, isRecommendedModel, modelLabel, modelNote } from './config.js';
import { choicesForCandidates, formatCatalog } from './models.js';
import { appendUsage, readUsage } from './usage.js';

const KIND_LABEL = { image: '图像', video: '视频', music: '音乐' };

function preview(text, max = 400) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function renderString(_args, value) {
  return [{ type: 'text', text: String(value ?? '') }];
}

const STRING_OUTPUT = {
  schema: { type: 'string' },
  render: renderString,
};

function modelChoices(config, preferred) {
  const ids = [preferred, ...config.allowedModels.filter((id) => id !== preferred)];
  // 没有 candidates 时默认折叠过时/非推荐模型，只列当前代推荐；preferred 是本次
  // 显式传入（或默认配置）的模型，即使过时也保留并标注，不静默丢掉显式请求。
  return ids
    .filter((id, index) => index === 0 || isRecommendedModel(id))
    .map((id) => ({ value: id, label: modelLabel(id), description: modelNote(id) }));
}

function assertAllowedModel(config, id) {
  if (!config.allowedModels.includes(id)) {
    throw new Error(`模型 ${JSON.stringify(id)} 不在允许列表里（可用：${config.allowedModels.join(', ')}）。`);
  }
  return id;
}

function fileParamDescription() {
  return '要发送给 Google AI Studio 的文件列表；每项为 { path, mime_type? }，相对路径以当前会话工作目录为基准。';
}

const FILES_SCHEMA = {
  type: 'array',
  description: fileParamDescription(),
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', required: true, description: '文件路径（绝对路径或相对会话 cwd）' },
      mime_type: { type: 'string', description: 'MIME 类型；省略时按扩展名识别' },
    },
  },
};

const IMAGE_ASPECT_RATIOS = new Set([
  '1:1', '3:2', '2:3', '3:4', '4:3', '1:4', '4:1', '4:5', '5:4', '1:8', '8:1', '9:16', '16:9', '21:9',
]);
const IMAGE_SIZES = new Set(['1K', '2K', '4K']);
const IMAGE_BACKGROUNDS = new Set(['opaque', 'transparent']);
const VIDEO_ASPECT_RATIOS = new Set(['16:9', '9:16']);
const VIDEO_RESOLUTIONS = new Set(['720p', '1080p']);

function optionValue(value) {
  if (typeof value !== 'string') return value === undefined || value === null ? undefined : value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function normalizeGenerationOptions(kind, args) {
  const out = {};
  const aspectRatio = optionValue(args.aspect_ratio);
  const imageSize = optionValue(args.image_size);
  const background = optionValue(args.background);
  const resolution = optionValue(args.resolution);
  const duration = optionValue(args.duration);

  if (kind === 'image') {
    if (aspectRatio !== undefined) {
      if (!IMAGE_ASPECT_RATIOS.has(aspectRatio)) {
        throw new Error(`aspect_ratio 对图像无效：${aspectRatio}。可用：${[...IMAGE_ASPECT_RATIOS].join(', ')}`);
      }
      out.aspectRatio = aspectRatio;
    }
    if (imageSize !== undefined) {
      const size = String(imageSize).toUpperCase();
      if (!IMAGE_SIZES.has(size)) throw new Error(`image_size 无效：${imageSize}。可用：1K, 2K, 4K`);
      out.imageSize = size;
    }
    if (background !== undefined) {
      const bg = String(background).toLowerCase();
      if (!IMAGE_BACKGROUNDS.has(bg)) throw new Error(`background 无效：${background}。可用：opaque, transparent`);
      out.background = bg;
    }
    if (resolution !== undefined || duration !== undefined) {
      throw new Error('resolution / duration 只用于视频生成；图像请用 image_size / aspect_ratio。');
    }
    return out;
  }

  if (kind === 'video') {
    if (aspectRatio !== undefined) {
      if (!VIDEO_ASPECT_RATIOS.has(aspectRatio)) {
        throw new Error(`aspect_ratio 对视频无效：${aspectRatio}。可用：16:9, 9:16`);
      }
      out.aspectRatio = aspectRatio;
    }
    if (resolution !== undefined) {
      const res = String(resolution).toLowerCase();
      if (!VIDEO_RESOLUTIONS.has(res)) throw new Error(`resolution 无效：${resolution}。可用：720p, 1080p`);
      out.resolution = res;
    }
    if (duration !== undefined) {
      const match = /^(\d{1,2})(?:\s*s)?$/i.exec(String(duration));
      if (match === null) throw new Error('duration 必须是整秒，例如 "5s" 或 5。');
      const seconds = Number(match[1]);
      if (seconds < 3 || seconds > 15) {
        throw new Error(`duration 超出范围：${seconds}s。默认视频模型支持 3–15 秒。`);
      }
      out.duration = `${seconds}s`;
    }
    if (imageSize !== undefined || background !== undefined) {
      throw new Error('image_size / background 只用于图像生成；视频请用 resolution / duration。');
    }
    return out;
  }

  if (aspectRatio !== undefined || imageSize !== undefined || background !== undefined || resolution !== undefined || duration !== undefined) {
    throw new Error('图像/视频生成参数只适用于 kind=image 或 kind=video。');
  }
  return out;
}

async function getCwd(ctx, exec) {
  if (exec.agent === undefined) throw new Error('缺少 agent 上下文，无法解析工作目录。');
  return ctx.workingDirectory.ensure(exec.agent, exec.signal);
}

const CONSENT_WAIT_MS = 120_000;

async function consentIfNeeded(ctx, exec, config, { action, target, files, choices, approvedSubagents }) {
  if (isSubagentAgent(exec.agent)) {
    const id = typeof exec.agent?.id === 'string' ? exec.agent.id : null;
    if (id !== null && approvedSubagents?.has(id)) return { accepted: true };
    return { accepted: false, reason: 'subagent-unapproved' };
  }
  const question = buildConsentQuestion({ action, target, files, choices });
  const request = {
    questions: [question],
    ...(exec.agent === undefined ? {} : { agent: exec.agent }),
    signal: exec.signal,
  };
  let answer;
  if (typeof ctx.userQuestions.askTimed === 'function' && typeof exec.callId === 'string') {
    // The timed path answers from the UI's pending-interaction card, survives a
    // client reconnect, and returns `pending` instead of a bogus refusal when
    // nobody answered before the deadline.
    const result = await ctx.userQuestions.askTimed(request, exec.callId, CONSENT_WAIT_MS);
    if (result && result.pending === true) return { accepted: false, reason: 'pending' };
    answer = result;
  } else {
    answer = await ctx.userQuestions.ask(request);
  }
  const verdict = interpretConsent(answer, choices);
  if (verdict.decision !== 'accept') {
    // 用户自答（没选任何一个选项，也没说否定/取消）：还不是同意——交主 session
    // 先分析，然后由 model 带 confirmed:true 再弹一次「确认执行」框。
    if (verdict.reason === 'unrecognized-answer' && typeof verdict.heard === 'string' && verdict.heard.trim() !== '') {
      return { accepted: false, reason: 'analyze-first', heard: verdict.heard };
    }
    return { accepted: false, reason: verdict.reason, heard: verdict.heard };
  }
  return { accepted: true, value: verdict.value };
}

function declinedMessage(reason, heard) {
  if (reason === 'pending') {
    return '等待用户选择超时（120 秒），本次没有调用 Gemini，也没有发送任何文件。问题可能仍留在界面上；需要时请重新发起。';
  }
  if (reason === 'subagent-unapproved') {
    return '这个子代理不是经用户同意的 gemini_delegate 启动的，不能调用 Gemini；没有发送任何文件。请由主代理调用 gemini_delegate。';
  }
  const heardNote = typeof heard === 'string' && heard.trim() !== '' ? `（你答的是：${heard.trim().slice(0, 120)}）` : '';
  return `用户没有同意调用 Gemini（${reason}）${heardNote}。没有发送任何文件；继续使用当前模型处理，不要擅自重试同一请求。`;
}

/** 用户自答之后的提示：先分析；要再执行就带 confirmed:true 再问一次。 */
function analyzeFirstMessage(tool, heard) {
  return `用户没有从选项里选，而是自己回答：「${heard}」。这还不是同意。\n`
    + '请主 session 先分析这条回答（它想要什么、要不要换模型或缩小范围；可以先调用 gemini_models 看分组列表，按任务折叠过时与不满足需求的模型，再把合适的 1–3 个 id 作为 candidates）。\n'
    + `若分析后决定继续：重新调用 ${tool} 并带 confirmed: true（可以同时改 model / candidates），会再弹一次「确认执行」框；用户确认后才真正发送。\n`
    + '不想继续就不要调用。';
}

function fileBytesOf(files) {
  return files.reduce((sum, file) => sum + (Number.isFinite(file.size) ? file.size : 0), 0);
}

function errorUsage(error) {
  const code = typeof error?.code === 'string' ? error.code : (error?.name ?? 'ERROR');
  const status = Number.isInteger(error?.status) ? error.status : null;
  return { code, status };
}

function usageCounts(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const numberOr = (...values) => values.find((value) => typeof value === 'number' && Number.isFinite(value)) ?? null;
  const prompt = numberOr(usage.promptTokenCount, usage.total_input_tokens);
  const output = numberOr(usage.candidatesTokenCount, usage.total_output_tokens);
  let total = numberOr(usage.totalTokenCount, usage.total_tokens);
  if (total === null && (prompt !== null || output !== null)) total = (prompt ?? 0) + (output ?? 0);
  return { prompt, output, total };
}

function tokenSummary(usage) {
  const counts = usageCounts(usage);
  if (counts === null) return '';
  const parts = [];
  if (counts.prompt !== null) parts.push(`输入 ${counts.prompt}`);
  if (counts.output !== null) parts.push(`输出 ${counts.output}`);
  if (counts.total !== null) parts.push(`合计 ${counts.total}`);
  if (parts.length === 0) return '';
  return `\n（用量：${parts.join('，')} tokens）`;
}

function perRequestCostUsd(price) {
  return Number.isFinite(price?.perRequestUsd) ? price.perRequestUsd : null;
}

function estimateCostUsd(model, usage, pricing) {
  const price = pricing?.[model];
  if (price === undefined) return null;
  const counts = usageCounts(usage);
  if (
    price !== undefined
    && Number.isFinite(price.inputPerMillionUsd)
    && Number.isFinite(price.outputPerMillionUsd)
    && counts !== null
    && counts.prompt !== null
    && counts.output !== null
  ) {
    return (counts.prompt * price.inputPerMillionUsd
      + counts.output * price.outputPerMillionUsd) / 1_000_000;
  }
  return perRequestCostUsd(price);
}

export function registerGeminiApi(ctx, config, { defineTool, credentialRef, resolveCredentialRef, fetchImpl, sleep, skillProvider }) {
  if (!config.enabled) return;
  // Only children spawned by gemini_delegate after the user's approval may call
  // the paid direct tools without a second question. Every other subagent fails closed.
  const approvedSubagents = new Set();

  async function logUsage(entry) {
    if (!config.usageLog) return;
    try {
      await appendUsage(config.usageLog, entry);
    } catch (error) {
      ctx.logger?.warn?.(`gemini-api: 用量记录写入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function checkBudget({ model }) {
    const budget = config.budget;
    if (!budget.enabled) return { allowed: true };
    if (!config.usageLog) {
      return { allowed: false, reason: 'budget-no-ledger', message: '预算守卫已启用但 usageLog 被禁用；本次没有调用 Gemini。' };
    }
    let records;
    try {
      records = await readUsage(config.usageLog);
    } catch (error) {
      return {
        allowed: false,
        reason: 'budget-unreadable',
        message: `预算守卫读取账本失败（${error instanceof Error ? error.message : String(error)}）；本次没有调用 Gemini。`,
      };
    }
    const today = new Date().toISOString().slice(0, 10);
    const todays = records.filter((record) => typeof record.ts === 'string' && record.ts.slice(0, 10) === today);
    const calls = todays.filter((record) => record.status !== 'declined' && record.status !== 'blocked').length;
    const spent = todays.reduce((sum, record) => sum + (Number.isFinite(record.estimatedCostUsd) ? record.estimatedCostUsd : 0), 0);
    if (budget.maxCallsPerDay > 0 && calls >= budget.maxCallsPerDay) {
      return {
        allowed: false,
        reason: 'budget-calls',
        message: `今日 Gemini 调用次数已达上限（${calls}/${budget.maxCallsPerDay}）；本次没有调用 Gemini。`,
      };
    }
    if (budget.maxEstimatedUsdPerDay > 0 && spent >= budget.maxEstimatedUsdPerDay) {
      return {
        allowed: false,
        reason: 'budget-usd-day',
        message: `今日估算花费已达上限（$${spent.toFixed(4)} / $${budget.maxEstimatedUsdPerDay}）；本次没有调用 Gemini。`,
      };
    }
    const perRequest = perRequestCostUsd(budget.pricing?.[model]);
    if (budget.maxEstimatedUsdPerCall > 0 && perRequest !== null && perRequest > budget.maxEstimatedUsdPerCall) {
      return {
        allowed: false,
        reason: 'budget-usd-call',
        message: `本次 ${model} 的单价估算 $${perRequest} 超过单次上限 $${budget.maxEstimatedUsdPerCall}；本次没有调用 Gemini。`,
      };
    }
    return { allowed: true };
  }

  const makeClient = () => createGeminiClient({
    apiBase: config.apiBase,
    resolveApiKey: async () => {
      const ref = credentialRef(config.apiKeyEnv);
      // `resolveCredentialRef` uses the credentials service when mounted and falls
      // back to the launch environment otherwise (DSH supports compositions without
      // the credentials service). Kept as a tiny fallback for direct unit tests.
      const value = typeof resolveCredentialRef === 'function'
        ? await resolveCredentialRef(ctx, ref)
        : (await ctx.credentials.resolve(ref))?.value;
      if (typeof value !== 'string' || value === '') {
        throw new Error(`缺少 Google API 凭据 ${config.apiKeyEnv}（请在 DSH 凭据里配置）。`);
      }
      return value;
    },
    fetchImpl,
    sleep,
    retry: config.retry,
  });
  let client = makeClient();
  // `apiBase` and `retry` are ordinary config fields, but `apiBase` is volatile
  // here (Web-editable): rebuild the client when the Loader republishes volatile
  // config values, so the next request uses the new endpoint.
  if (typeof ctx.on === 'function') {
    ctx.on('loader/volatile-update', () => { client = makeClient(); });
  }

  // ── 实时模型列表（2026-12-28）──────────────────────────────────────────
  // 不再只有写死的三个 id：gemini_models 从 API 拉实时列表，主 session 初筛后把
  // id 列表作为 candidates 交进确认框（带擅长说明）。缓存 10 分钟，避免每次确认都拉。
  let catalogCache = { at: 0, list: null };
  async function loadCatalog() {
    if (catalogCache.list !== null && Date.now() - catalogCache.at < 10 * 60_000) return catalogCache.list;
    const list = await client.listModels();
    catalogCache = { at: Date.now(), list };
    return list;
  }

  async function resolveModel(config, input, preferred, candidates) {
    const wanted = typeof input === 'string' && input.trim() !== '' ? input.trim() : preferred;
    if (config.allowedModels.includes(wanted)) return wanted;
    if (Array.isArray(candidates) && candidates.map((x) => String(x).trim()).includes(wanted)) return wanted;
    try {
      const catalog = await loadCatalog();
      if (catalog.some((m) => m.id === wanted)) return wanted;
    } catch { /* fall through to the error */ }
    throw new Error(`模型 ${JSON.stringify(wanted)} 不在配置的允许列表里，也不在实时 Gemini 模型列表里（允许：${config.allowedModels.join(', ')}；可先调用 gemini_models）。`);
  }

  async function buildModelChoices(config, preferred, candidates) {
    if (Array.isArray(candidates) && candidates.length > 0) {
      try {
        const catalog = await loadCatalog();
        const picked = choicesForCandidates(catalog, preferred, candidates);
        if (picked.length > 0) return [...picked, agentChoice(preferred)];
      } catch { /* fall through to static labels */ }
      const fallback = candidates.map((id) => {
        const key = String(id).trim();
        return { value: key, label: modelLabel(key), description: modelNote(key) ?? '' };
      });
      return [...fallback, agentChoice(preferred)];
    }
    return [...modelChoices(config, preferred), agentChoice(preferred)];
  }

  ctx.tools.register(defineTool({
    name: 'gemini_models',
    description:
      'List the live Gemini model catalog from the Gemini API, grouped for shortlisting: current-generation recommendations, '
      + 'older/outdated models (collapsed by default), and models not applicable to analyze/delegate (transcribe/live/robotics/aliases/etc.). '
      + 'Each entry carries its positioning, price (or an explicit "not registered, check Google pricing"), status and input modalities. '
      + 'After calling it, fold away outdated models (older generation / rolling aliases / deprecated) and models that cannot meet this task '
      + '(unsupported modality, insufficient context, over budget), then pass only the suitable 1–3 ids as candidates to gemini_analyze / gemini_delegate. '
      + 'Never hand the whole live list to the user; the consent box already shows each candidate with its strengths and cost, so a user who knows nothing about models can choose.',
    parameters: {},
    output: STRING_OUTPUT,
    timeoutMs: 60_000,
    async execute() {
      try {
        return formatCatalog(await loadCatalog());
      } catch (error) {
        return `实时模型列表拉取失败：${error instanceof Error ? error.message : String(error)}。静态备选：${config.allowedModels.join(', ')}。`;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'gemini_analyze',
    description:
      'Use a Google Gemini model through the Gemini native API to analyze files (text, images, audio, video, PDF, documents). '
      + 'Sends the listed files to Google AI Studio and may cost money. When called by the root agent it asks the user for consent first; '
      + 'only a subagent started by gemini_delegate after that approval may call it without asking. Use this for audio/video/PDF and other non-image inputs, '
      + 'or when a direct one-shot Gemini call is enough.',
    parameters: {
      prompt: { type: 'string', required: true, description: '要交给 Gemini 的完整提示词/任务。' },
      files: FILES_SCHEMA,
      model: {
        type: 'string',
        description: `要用的 Gemini 模型 id；可选：${config.allowedModels.join(', ')}（或 gemini_models 返回的实时列表）；默认 ${config.models.analyze}。`,
      },
      candidates: {
        type: 'array',
        items: { type: 'string' },
        description: '主 session 初筛后的模型 id 列表（最多 1–3 个，来自 gemini_models 的分组）：先按本次任务需求折叠掉过时（旧代 / 滚动别名 / 已弃用）与不能满足需求（模态不支持、上下文不够、价格超预算）的模型，不要把全部模型塞给用户；确认框会列出每个候选的特色与花销，显式传入的过时模型仍会保留但标注「过时」。省略则用配置的 allowedModels（默认折叠过时模型）。',
      },
      confirmed: {
        type: 'boolean',
        description: '用户自答经主 session 分析后，设为 true 再弹一次「确认执行」框；用户确认后才执行。',
      },
    },
    output: STRING_OUTPUT,
    timeoutMs: config.timeouts.analyze,
    async execute(args, exec) {
      const startedAt = Date.now();
      const cwd = await getCwd(ctx, exec);
      const files = await inspectFiles(args.files, cwd);
      const requested = await resolveModel(config, args.model, config.models.analyze, args.candidates);
      const confirmed = args.confirmed === true;
      const choices = confirmed
        ? [{ value: requested, label: '确认执行', description: `模型 ${requested}；用户确认后才发送` }]
        : await buildModelChoices(config, requested, args.candidates);
      const baseUsage = {
        tool: 'gemini_analyze',
        model: requested,
        fileCount: files.length,
        fileBytes: fileBytesOf(files),
      };
      const budget = await checkBudget({ model: requested });
      if (!budget.allowed) {
        await logUsage({ ...baseUsage, status: 'blocked', reason: budget.reason, durationMs: Date.now() - startedAt });
        return budget.message;
      }
      const verdict = await consentIfNeeded(ctx, exec, config, {
        action: `${confirmed ? '最终确认 · ' : ''}用 Gemini 分析：${preview(args.prompt)}`,
        target: `${confirmed ? '最终确认 · ' : ''}Google Gemini（AI Studio）`,
        files,
        choices,
        approvedSubagents,
      });
      if (!verdict.accepted) {
        if (verdict.reason === 'analyze-first') {
          await logUsage({ ...baseUsage, status: 'deferred', reason: 'analyze-first', ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
          return analyzeFirstMessage(baseUsage.tool, verdict.heard);
        }
        await logUsage({ ...baseUsage, status: 'declined', reason: verdict.reason, ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
        return declinedMessage(verdict.reason, verdict.heard);
      }
      const model = typeof verdict.value === 'string' ? verdict.value : requested;
      try {
        const result = await client.analyze({
          model,
          prompt: args.prompt,
          files,
          maxInlineBytes: config.maxInlineBytes,
          signal: exec.signal,
        });
        await logUsage({
          ...baseUsage,
          model,
          status: 'ok',
          finishReason: result.finishReason ?? null,
          usage: result.usage ?? null,
          estimatedCostUsd: estimateCostUsd(model, result.usage, config.budget.pricing),
          durationMs: Date.now() - startedAt,
        });
        const suffix = result.finishReason && result.finishReason !== 'STOP'
          ? `\n（finishReason: ${result.finishReason}）`
          : '';
        return `Gemini ${model} 的分析结果：\n${result.text || '（没有文本输出）'}${suffix}${tokenSummary(result.usage)}`;
      } catch (error) {
        await logUsage({ ...baseUsage, model, status: 'error', error: errorUsage(error), durationMs: Date.now() - startedAt });
        throw error;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'gemini_generate',
    description:
      'Generate an image, video or music asset with Google AI Studio generation models (Nano Banana 3, Gemini Omni, Lyria 4) and save the result into the workspace. '
      + 'Optional image args: aspect_ratio, image_size (1K/2K/4K), background; optional video args: aspect_ratio (16:9/9:16), resolution (720p/1080p), duration (3-15s). Invalid combinations fail before consent or billing. '
      + 'When called by the root agent it asks the user for consent first. Use gemini_delegate (with Blender) for 3D models — there is no native text-to-mesh model in Gemini.',
    parameters: {
      kind: {
        type: 'string',
        required: true,
        description: '生成类型：image（图像）、video（视频）或 music（音乐）。3D 请改用 gemini_delegate。',
      },
      prompt: { type: 'string', required: true, description: '生成提示词/任务。' },
      files: FILES_SCHEMA,
      model: { type: 'string', description: '生成模型 id；省略时按 kind 取插件配置的默认值。' },
      output_dir: { type: 'string', description: `产物保存目录；省略时用会话 cwd 下的 ${config.outputDir}。` },
      confirmed: {
        type: 'boolean',
        description: '用户自答经主 session 分析后，设为 true 再弹一次「确认执行」框；用户确认后才执行。',
      },
      aspect_ratio: { type: 'string', description: '图像/视频宽高比：图像支持 1:1、3:2、2:3、3:4、4:3、1:4、4:1、4:5、5:4、1:8、8:1、9:16、16:9、21:9；视频支持 16:9、9:16。' },
      image_size: { type: 'string', description: '图像分辨率档位：1K、2K 或 4K（默认 1K）。' },
      background: { type: 'string', description: '图像背景：opaque 或 transparent。' },
      resolution: { type: 'string', description: '视频分辨率：720p（默认）或 1080p。' },
      duration: { type: 'string', description: '视频时长（整秒，例如 "5s" 或 5）；默认视频模型支持 3–15 秒。' },
    },
    output: STRING_OUTPUT,
    timeoutMs: config.timeouts.generate,
    async execute(args, exec) {
      const startedAt = Date.now();
      const kind = String(args.kind ?? '').trim().toLowerCase();
      if (!Object.hasOwn(KIND_LABEL, kind)) {
        throw new Error('kind 必须是 image、video 或 music；3D 请用 gemini_delegate（Blender 路线）。');
      }
      const options = normalizeGenerationOptions(kind, args);
      const cwd = await getCwd(ctx, exec);
      const files = await inspectFiles(args.files, cwd);
      const model = typeof args.model === 'string' && args.model.trim() !== ''
        ? args.model.trim()
        : config.models[kind];
      const outputDir = resolvePath(cwd, typeof args.output_dir === 'string' && args.output_dir.trim() !== ''
        ? args.output_dir.trim()
        : config.outputDir);
      const confirmed = args.confirmed === true;
      const choices = confirmed
        ? [{ value: 'go', label: '确认执行', description: `模型 ${model}；产物将保存到 ${outputDir}` }]
        : [{
          value: 'go',
          label: `开始生成（${model}）`,
          description: `${generationNote(model)}；产物将保存到 ${outputDir}`,
        }, agentChoice('go', '由发起调用的智能体沿用它的模型选择，直接开始生成。')];
      const baseUsage = {
        tool: 'gemini_generate',
        kind,
        model,
        fileCount: files.length,
        fileBytes: fileBytesOf(files),
        ...(Object.keys(options).length > 0 ? { parameters: options } : {}),
      };
      const budget = await checkBudget({ model });
      if (!budget.allowed) {
        await logUsage({ ...baseUsage, status: 'blocked', reason: budget.reason, durationMs: Date.now() - startedAt });
        return budget.message;
      }
      const verdict = await consentIfNeeded(ctx, exec, config, {
        action: `${confirmed ? '最终确认 · ' : ''}生成${KIND_LABEL[kind]}：${preview(args.prompt)}`,
        target: `${confirmed ? '最终确认 · ' : ''}Google AI Studio ${KIND_LABEL[kind]}生成（${model}）`,
        files,
        choices,
        approvedSubagents,
      });
      if (!verdict.accepted) {
        if (verdict.reason === 'analyze-first') {
          await logUsage({ ...baseUsage, status: 'deferred', reason: 'analyze-first', ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
          return analyzeFirstMessage(baseUsage.tool, verdict.heard);
        }
        await logUsage({ ...baseUsage, status: 'declined', reason: verdict.reason, ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
        return declinedMessage(verdict.reason, verdict.heard);
      }
      const request = {
        model,
        prompt: args.prompt,
        files,
        maxInlineBytes: config.maxInlineBytes,
        outputDir,
        signal: exec.signal,
        ...options,
      };
      try {
        const result = kind === 'image'
          ? await client.generateImage(request)
          : kind === 'video'
            ? await client.generateVideo(request)
            : await client.generateMusic(request);
        await logUsage({
          ...baseUsage,
          status: 'ok',
          finishReason: result.finishReason ?? null,
          usage: result.usage ?? null,
          estimatedCostUsd: estimateCostUsd(model, result.usage, config.budget.pricing),
          outputs: Array.isArray(result.files) ? result.files.map((f) => f.path) : [],
          outputBytes: Array.isArray(result.files) ? result.files.reduce((sum, f) => sum + (f.bytes ?? 0), 0) : 0,
          durationMs: Date.now() - startedAt,
        });
        const lines = [];
        const parameterNote = Object.entries(options).map(([key, value]) => `${key}=${value}`).join('，');
        lines.push(`Gemini ${kind} 生成完成（模型 ${model}${parameterNote ? `；${parameterNote}` : ''}）。`);
        if (Array.isArray(result.files) && result.files.length > 0) {
          lines.push('生成文件：');
          for (const f of result.files) lines.push(`- ${f.path}（${f.mimeType}，${f.bytes} 字节）`);
        } else {
          lines.push('（没有返回文件）');
        }
        if (result.text) lines.push(`模型文字说明：\n${result.text}`);
        const tokens = tokenSummary(result.usage);
        if (tokens) lines.push(tokens.trimStart());
        return lines.join('\n');
      } catch (error) {
        await logUsage({ ...baseUsage, status: 'error', error: errorUsage(error), durationMs: Date.now() - startedAt });
        throw error;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'gemini_delegate',
    description:
      'Ask the user for consent, then spawn a DSH subagent running google/gemini-4-neon to handle a complex multimodal task (for example iterating with screenshots, audio/video analysis, or writing Blender scripts and exporting STL/GLB for 3D). '
      + 'The subagent inherits this preset and can use gemini_analyze / gemini_generate; only the child started by this approved delegate may call those tools without a second consent question, other subagents are refused. The tool waits for its final answer. '
      + 'For simple asset generation use gemini_generate directly instead.',
    parameters: {
      task: { type: 'string', required: true, description: '交给 Gemini 子代理的完整、自包含任务。' },
      files: FILES_SCHEMA,
      model: {
        type: 'string',
        description: `子代理使用的 Gemini 模型；可选：${config.allowedModels.join(', ')}（或 gemini_models 返回的实时列表）；默认 ${config.models.delegate}。`,
      },
      candidates: {
        type: 'array',
        items: { type: 'string' },
        description: '主 session 初筛后的模型 id 列表（最多 1–3 个，来自 gemini_models 的分组）：先按本次任务需求折叠掉过时（旧代 / 滚动别名 / 已弃用）与不能满足需求（模态不支持、上下文不够、价格超预算）的模型，不要把全部模型塞给用户；确认框会列出每个候选的特色与花销，显式传入的过时模型仍会保留但标注「过时」。省略则用配置的 allowedModels（默认折叠过时模型）。',
      },
      confirmed: {
        type: 'boolean',
        description: '用户自答经主 session 分析后，设为 true 再弹一次「确认执行」框。',
      },
    },
    output: STRING_OUTPUT,
    timeoutMs: config.timeouts.delegate,
    async execute(args, exec) {
      const startedAt = Date.now();
      if (isSubagentAgent(exec.agent)) {
        throw new Error('子代理不能再委派 Gemini 子代理；请直接使用 gemini_analyze / gemini_generate 或其它工具。');
      }
      const cwd = await getCwd(ctx, exec);
      const files = await inspectFiles(args.files, cwd);
      const requested = await resolveModel(config, args.model, config.models.delegate, args.candidates);
      const confirmed = args.confirmed === true;
      const choices = confirmed
        ? [{ value: requested, label: '确认执行', description: `模型 ${requested}；用户确认后才启动子代理` }]
        : await buildModelChoices(config, requested, args.candidates);
      const baseUsage = {
        tool: 'gemini_delegate',
        model: requested,
        fileCount: files.length,
        fileBytes: fileBytesOf(files),
      };
      const budget = await checkBudget({ model: requested });
      if (!budget.allowed) {
        await logUsage({ ...baseUsage, status: 'blocked', reason: budget.reason, durationMs: Date.now() - startedAt });
        return budget.message;
      }
      const verdict = await consentIfNeeded(ctx, exec, config, {
        action: `${confirmed ? '最终确认 · ' : ''}委派子代理处理：${preview(args.task)}`,
        target: `${confirmed ? '最终确认 · ' : ''}Gemini 4 子代理（AI Studio）`,
        files,
        choices,
        approvedSubagents,
      });
      if (!verdict.accepted) {
        if (verdict.reason === 'analyze-first') {
          await logUsage({ ...baseUsage, status: 'deferred', reason: 'analyze-first', ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
          return analyzeFirstMessage(baseUsage.tool, verdict.heard);
        }
        await logUsage({ ...baseUsage, status: 'declined', reason: verdict.reason, ...(verdict.heard === undefined ? {} : { answer: verdict.heard }), durationMs: Date.now() - startedAt });
        return declinedMessage(verdict.reason, verdict.heard);
      }
      const model = typeof verdict.value === 'string' ? verdict.value : requested;
      const prompt = buildDelegatePrompt({ task: args.task, files, model });
      const childId = randomUUID();
      approvedSubagents.add(childId);
      const cancelled = new Error('Gemini 子代理已取消（调用被中止）。');
      cancelled.code = 'ABORTED';
      let rejectAbort;
      const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
      const onAbort = () => rejectAbort(cancelled);
      if (exec.signal?.aborted) onAbort();
      else exec.signal?.addEventListener('abort', onAbort, { once: true });
      let activation;
      let result;
      try {
        if (exec.signal?.aborted) throw cancelled;
        activation = await ctx.subagents.startActivation({
          provider: 'spawn',
          label: 'gemini-delegate',
          childId,
          prompt: [{ type: 'text', text: prompt }],
          parent: exec.agent,
          signal: exec.signal,
          delivery: 'caller',
          agentOptions: { provider: config.provider, model, reasoningEffort: 'high' },
          cwd,
        });
        result = await Promise.race([activation.result, abortPromise]);
      } catch (error) {
        await logUsage({ ...baseUsage, model, status: 'error', error: errorUsage(error), durationMs: Date.now() - startedAt });
        throw error;
      } finally {
        exec.signal?.removeEventListener('abort', onAbort);
        if (activation !== undefined) {
          try { await activation.dispose(); } catch { /* already released */ }
        }
        approvedSubagents.delete(childId);
      }
      await logUsage({
        ...baseUsage,
        model,
        status: result.stopReason === 'completed' ? 'ok' : 'incomplete',
        stopReason: result.stopReason,
        childId,
        durationMs: Date.now() - startedAt,
      });
      const text = extractTextBlocks(result.output);
      const stopNote = result.stopReason === 'completed'
        ? ''
        : `\n（子代理停止原因：${result.stopReason}${result.diagnostic ? `；诊断：${result.diagnostic}` : ''}）`;
      return `Gemini 子代理（${model}）的结果：\n${text || '（没有文本输出）'}${stopNote}`;
    },
  }));

  if (skillProvider !== undefined) {
    ctx.skills.registerProvider(() => skillProvider);
  }
}
