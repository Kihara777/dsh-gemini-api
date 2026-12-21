import { fileURLToPath } from 'node:url';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials';
import { BUNDLED_SKILL_RANK } from '@deepseek-ai/dsh-skill';
import { resolveConfig } from './config.js';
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

export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig);
  if (!config.enabled) return;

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
