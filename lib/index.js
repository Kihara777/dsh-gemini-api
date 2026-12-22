import { fileURLToPath } from 'node:url';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials';
import { BUNDLED_SKILL_RANK } from '@deepseek-ai/dsh-skill';
import z from '@deepseek-ai/schemastery';
import { resolveConfig, unwrapConfig } from './config.js';
import { registerGeminiApi } from './register.js';
import { createSkillProvider } from './skill.js';

export const name = 'gemini-api';

export const inject = [
  'tools',
  'skills',
  'userQuestions',
  'subagents',
  'workingDirectory',
];

const SKILL_NAME = 'gemini-multimodal';
const SKILL_DESCRIPTION =
  '当任务涉及截图/图片、音频、视频、PDF/文档的理解，或图像/视频/音乐/3D 模型生成时使用：'
  + '通过 Google Gemini / AI Studio 的工具与子代理完成，用户同意后调用，并评估返回结果。';

/**
 * Plugin config schema (DSH native settings form).
 *
 * Only the fields a user may edit while the plugin runs carry `.volatile()` —
 * the DSH settings service projects exactly those into a Web configuration
 * form and updates the same `Volatile` references live when saved. Ordinary
 * fields (`enabled`, `allowedModels`, `timeouts`, `retry`, `usageLog`,
 * `maxInlineBytes`) stay configuration-file-only: editing them restarts the
 * plugin. Unknown keys are preserved by schemastery's open objects.
 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  provider: z.string().default('google').volatile(),
  apiKeyEnv: z.string().role('credential-ref').default('GOOGLE_API_KEY').volatile(),
  apiBase: z.string().default('https://generativelanguage.googleapis.com').volatile(),
  defaultModel: z.string().default('gemini-4-neon').volatile(),
  models: z.object({
    analyze: z.string(),
    delegate: z.string(),
    image: z.string(),
    video: z.string(),
    music: z.string(),
  }).volatile(),
  outputDir: z.string().default('gemini-output').volatile(),
  budget: z.object({
    enabled: z.boolean().default(false),
    maxCallsPerDay: z.number().default(0),
    maxEstimatedUsdPerDay: z.number().default(0),
    maxEstimatedUsdPerCall: z.number().default(0),
  }).volatile(),
});

/**
 * A read-through view over `resolveConfig(unwrapConfig(rawConfig))`.
 * Each property read re-evaluates the live Volatile references, so an edit
 * saved from the Web form takes effect on the next operation without a
 * plugin restart. Consumers keep using `config.xxx` unchanged.
 */
function liveConfig(rawConfig) {
  const read = () => resolveConfig(unwrapConfig(rawConfig));
  return new Proxy({}, {
    get: (_target, prop) => Reflect.get(read(), prop),
    has: (_target, prop) => prop in read(),
    ownKeys: () => Reflect.ownKeys(read()),
    getOwnPropertyDescriptor: (_target, prop) => {
      const descriptor = Object.getOwnPropertyDescriptor(read(), prop);
      return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
    },
  });
}

export function apply(ctx, rawConfig) {
  const config = liveConfig(rawConfig);
  if (!resolveConfig(unwrapConfig(rawConfig)).enabled) return;

  const skillDir = fileURLToPath(new URL('../skills/gemini-multimodal/', import.meta.url));
  const skillBody = new URL('../skills/gemini-multimodal/SKILL.md', import.meta.url);
  const skillProvider = createSkillProvider({
    name: SKILL_NAME,
    description: SKILL_DESCRIPTION,
    bodyUrl: skillBody,
    resourceBasePath: skillDir,
    rank: BUNDLED_SKILL_RANK,
  });
  registerGeminiApi(ctx, config, { defineTool, credentialRef, resolveCredentialRef, skillProvider });
}
