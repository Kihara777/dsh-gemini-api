import { stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve } from 'node:path';

/** Common MIME types accepted by the Gemini API. */
const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.m4a': 'audio/m4a',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.wmv': 'video/wmv',
  '.flv': 'video/x-flv',
  '.3gp': 'video/3gpp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/plain',
  '.py': 'text/plain',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});

export function detectMimeType(filePath, declared) {
  if (typeof declared === 'string' && declared.trim() !== '') return declared.trim();
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? null;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/**
 * Validate local file arguments and resolve them into absolute paths.
 * @param {Array<{path: string, mime_type?: string} | string>} files
 * @param {string} cwd
 */
export async function inspectFiles(files, cwd) {
  if (files === undefined || files === null) return [];
  if (!Array.isArray(files)) throw new Error('files 必须是数组。');
  const out = [];
  for (const item of files) {
    const rawPath = typeof item === 'string' ? item : item?.path;
    if (typeof rawPath !== 'string' || rawPath.trim() === '') {
      throw new Error('files 的每一项都必须有非空的 path。');
    }
    const absolutePath = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
    let info;
    try {
      info = await stat(absolutePath);
    } catch {
      throw new Error(`文件不存在：${rawPath}`);
    }
    if (!info.isFile()) throw new Error(`不是普通文件：${rawPath}`);
    const declared = typeof item === 'object' && item !== null ? item.mime_type : undefined;
    const mimeType = detectMimeType(absolutePath, declared);
    if (mimeType === null) {
      throw new Error(`无法识别文件类型：${rawPath}；请在 files[].mime_type 里写明 MIME 类型。`);
    }
    out.push({
      path: rawPath,
      absolutePath,
      mimeType,
      size: info.size,
      name: basename(absolutePath),
    });
  }
  return out;
}

/** Format inspected files for a user-facing consent question or prompt. */
export function describeFiles(files) {
  if (!files || files.length === 0) return '（没有文件，只发送提示词）';
  return files.map((f) => `· ${f.path}（${f.mimeType}，${formatBytes(f.size)}）`).join('\n');
}
