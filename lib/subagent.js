import { describeFiles } from './files.js';

/** Same detection as Kitsunome's journal-catchup: durable session header wins. */
export function isSubagentAgent(agent) {
  const header = agent?.session?.header;
  const depth = Number(header?.delegationDepth ?? agent?.delegationDepth ?? 0);
  if (Number.isFinite(depth) && depth > 0) return true;
  return header?.origin === 'subagent';
}

/** Build the self-contained prompt given to the Gemini subagent. */
export function buildDelegatePrompt({ task, files, model }) {
  const fileBlock = files.length === 0
    ? '（没有附文件）'
    : files.map((f) => `- ${f.absolutePath}（${f.mimeType}，${f.size} 字节）`).join('\n');
  return [
    `你是被掌灯模式主代理委派来处理多模态任务的子代理（模型：google/${model}）。`,
    '用户已经批准了这次调用以及下面列出的文件发往 Google AI Studio；你不需要再向用户提问。',
    '',
    '任务：',
    task,
    '',
    '可用文件（绝对路径）：',
    fileBlock,
    '',
    '你可以使用的工具：',
    '- read_image：查看图片（返回图片给模型）。',
    '- gemini_analyze：需要把音频 / 视频 / PDF / 文档直接交给 Gemini 原生 API 时使用，传上面列出的绝对路径。',
    '- gemini_generate：生成图像 / 视频 / 音乐，产物会保存到工作区。',
    '- 其它常规工具（read / write / edit / bash 等）。若要生成 3D 模型，请用 Blender（本机 PATH 上有 blender）写脚本并导出 STL/GLB。',
    '',
    '要求：',
    '- 先确认文件存在、类型正确；不要凭空编造视觉或音频内容。',
    '- 最后一条 assistant 消息给出完整、可直接使用的结果；如有生成文件，列出绝对路径。',
    '- 失败或无法完成时，明确说明原因与已尝试的步骤。',
  ].join('\n');
}

export function extractTextBlocks(blocks) {
  if (!Array.isArray(blocks)) return '';
  const parts = [];
  for (const block of blocks) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.join('\n').trim();
}

/** Render a short description of the files for tool result messages. */
export function fileSummary(files) {
  return describeFiles(files);
}
