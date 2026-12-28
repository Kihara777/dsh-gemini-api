import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

export class GeminiApiError extends Error {
  constructor(message, { code = 'GEMINI_API_ERROR', status, cause, retryable = false } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

const MEDIA_EXT_BY_MIME = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
};

function extensionForMime(mime, fallback = '.bin') {
  const mapped = MEDIA_EXT_BY_MIME[mime];
  if (mapped !== undefined) return mapped;
  const sub = String(mime ?? '').split('/')[1]?.split(';')[0];
  const ext = sub ? extname(`x.${sub}`) : '';
  return ext === '' ? fallback : ext;
}

export function extractText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && typeof p.text === 'string' && p.thought !== true)
    .map((p) => p.text)
    .join('')
    .trim();
}

function extractInlineMedia(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return [];
  return parts
    .filter((p) => p && p.inlineData && typeof p.inlineData.data === 'string')
    .map((p) => ({
      mimeType: p.inlineData.mimeType ?? 'application/octet-stream',
      data: p.inlineData.data,
    }));
}

function interactionContent(data, type) {
  const found = [];
  for (const step of Array.isArray(data?.steps) ? data.steps : []) {
    for (const item of Array.isArray(step?.content) ? step.content : []) {
      if (item && item.type === type) found.push(item);
    }
  }
  return found;
}

function extractInteractionText(data) {
  return interactionContent(data, 'text')
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .join('')
    .trim();
}

function errorMessageFromText(text) {
  if (typeof text !== 'string' || text.trim() === '') return '';
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.error?.message === 'string') return parsed.error.message.slice(0, 1000);
  } catch { /* not JSON */ }
  return text.slice(0, 1000);
}

function classifyError(status, data) {
  const apiCode = typeof data?.error?.code === 'string' ? data.error.code : undefined;
  if (status === 402) return { code: 'CREDITS_EXHAUSTED', retryable: false };
  if (status === 429) {
    return {
      code: apiCode === 'quota_exceeded' ? 'QUOTA_EXCEEDED' : 'RATE_LIMITED',
      retryable: true,
    };
  }
  if (status === 401 || status === 403) return { code: 'AUTH', retryable: false };
  if (status === 404) return { code: 'MODEL_NOT_FOUND', retryable: false };
  if (status === 400) return { code: 'BAD_REQUEST', retryable: false };
  if (status >= 500) return { code: 'SERVER_ERROR', retryable: true };
  return { code: 'GEMINI_API_ERROR', retryable: false };
}

function redactSecret(text, secret) {
  const value = String(text ?? '');
  if (typeof secret !== 'string' || secret === '') return value;
  return value.split(secret).join('[REDACTED]');
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DEFAULT_RETRY = { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 1 };

/**
 * Create a small client for the Gemini native API (AI Studio endpoint).
 * @param {object} options
 * @param {string} options.apiBase
 * @param {() => Promise<string>} options.resolveApiKey
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {{maxRetries?: number, baseDelayMs?: number, maxDelayMs?: number}} [options.retry]
 */
export function createGeminiClient({
  apiBase,
  resolveApiKey,
  fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  retry = DEFAULT_RETRY,
}) {
  const base = String(apiBase).replace(/\/+$/, '');
  const retryPolicy = {
    maxRetries: Number.isInteger(retry?.maxRetries) && retry.maxRetries > 0 ? retry.maxRetries : 0,
    baseDelayMs: Number.isFinite(retry?.baseDelayMs) && retry.baseDelayMs >= 0 ? retry.baseDelayMs : 0,
    maxDelayMs: Number.isFinite(retry?.maxDelayMs) && retry.maxDelayMs >= 0 ? retry.maxDelayMs : 0,
  };
  const responseSecrets = new WeakMap();
  let lastSecret = '';

  function abortError(signal) {
    const cause = signal?.reason;
    return new GeminiApiError('请求已取消。', { code: 'ABORTED', cause: cause instanceof Error ? cause : undefined });
  }

  async function waitDelay(ms, signal) {
    if (signal?.aborted) throw abortError(signal);
    if (ms <= 0) {
      await sleep(0);
      return;
    }
    if (signal === undefined) {
      await sleep(ms);
      return;
    }
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(abortError(signal));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([sleep(ms), aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function apiFetch(url, { method = 'GET', headers = {}, body, signal, retryServerErrors = true } = {}) {
    const apiKey = await resolveApiKey();
    if (typeof apiKey !== 'string' || apiKey === '') {
      throw new GeminiApiError('缺少 Google API 凭据（GOOGLE_API_KEY）。', { code: 'MISSING_CREDENTIAL' });
    }
    lastSecret = apiKey;
    let attempt = 0;
    for (;;) {
      let response;
      try {
        response = await fetchImpl(url, {
          method,
          headers: { 'x-goog-api-key': apiKey, ...headers },
          ...(body === undefined ? {} : { body }),
          signal,
        });
      } catch (error) {
        if (signal?.aborted) throw abortError(signal);
        const detail = redactSecret(error instanceof Error ? error.message : String(error), apiKey);
        throw new GeminiApiError(`网络请求失败：${detail}`, { code: 'NETWORK_ERROR', cause: error });
      }
      responseSecrets.set(response, apiKey);
      const status = response.status;
      const shouldRetry = status === 429 || (retryServerErrors && status >= 500);
      if (!shouldRetry || attempt >= retryPolicy.maxRetries || signal?.aborted) return response;
      try { await response.body?.cancel?.(); } catch { /* best-effort drain */ }
      attempt += 1;
      const delay = Math.min(retryPolicy.baseDelayMs * (2 ** (attempt - 1)), retryPolicy.maxDelayMs);
      await waitDelay(delay, signal);
    }
  }

  async function expectJson(response, label) {
    let text = '';
    try {
      text = await response.text();
    } catch { /* body unavailable */ }
    let data = null;
    if (text !== '') {
      try { data = JSON.parse(text); } catch { /* leave null */ }
    }
    if (!response.ok) {
      const classified = classifyError(response.status, data);
      const secret = responseSecrets.get(response) ?? lastSecret;
      const message = redactSecret(data?.error?.message ?? errorMessageFromText(text) ?? response.statusText, secret);
      throw new GeminiApiError(`${label}失败（HTTP ${response.status}）：${message || '未知错误'}`, {
        ...classified,
        status: response.status,
      });
    }
    if (data === null) {
      throw new GeminiApiError(`${label}返回了无法解析的响应。`, { code: 'BAD_RESPONSE' });
    }
    return data;
  }

  async function generateContent({ model, parts, generationConfig, signal }) {
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await apiFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        ...(generationConfig === undefined ? {} : { generationConfig }),
      }),
      signal,
      // A 5xx after the model may have billed the request; do not auto-repeat
      // a generation POST. 429 is safe (not admitted) and still retried.
      retryServerErrors: false,
    });
    return expectJson(response, `Gemini ${model} 生成`);
  }

  async function uploadFile({ bytes, mimeType, displayName, signal }) {
    const startResponse = await apiFetch(`${base}/upload/v1beta/files`, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
      signal,
    });
    if (!startResponse.ok) {
      const text = await startResponse.text().catch(() => '');
      let errorData = null;
      try { errorData = JSON.parse(text); } catch { /* not JSON */ }
      const classified = classifyError(startResponse.status, errorData);
      const message = redactSecret(errorMessageFromText(text), responseSecrets.get(startResponse) ?? lastSecret);
      throw new GeminiApiError(`上传文件失败（HTTP ${startResponse.status}）：${message || '未知错误'}`, {
        ...classified,
        status: startResponse.status,
      });
    }
    const uploadUrl = startResponse.headers?.get?.('x-goog-upload-url');
    if (!uploadUrl) {
      throw new GeminiApiError('上传文件失败：响应里没有 x-goog-upload-url。', { code: 'BAD_RESPONSE' });
    }
    const uploadResponse = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: {
        'X-Goog-Upload-Command': 'upload, finalize',
        'X-Goog-Upload-Offset': '0',
        'content-length': String(bytes.byteLength),
      },
      body: bytes,
      signal,
    });
    const uploaded = await expectJson(uploadResponse, '上传文件');
    let file = uploaded.file ?? uploaded;
    const deadline = Date.now() + 180_000;
    while (file?.state !== undefined && file.state !== 'ACTIVE') {
      if (Date.now() > deadline) {
        throw new GeminiApiError(`上传的文件在 180 秒内没有进入 ACTIVE 状态：${file.name ?? displayName}`, {
          code: 'UPLOAD_TIMEOUT',
        });
      }
      await sleep(2_000);
      const poll = await apiFetch(`${base}/v1beta/${file.name}`, { signal });
      const pollJson = await expectJson(poll, '查询文件状态');
      file = pollJson.file ?? pollJson;
    }
    if (typeof file?.uri !== 'string' || file.uri === '') {
      throw new GeminiApiError('上传文件失败：响应里没有文件 URI。', { code: 'BAD_RESPONSE' });
    }
    return file;
  }

  async function buildParts({ prompt, files, maxInlineBytes, signal }) {
    const parts = [];
    if (typeof prompt === 'string' && prompt !== '') parts.push({ text: prompt });
    let inlineBytes = 0;
    for (const file of files) {
      const bytes = await readFile(file.absolutePath, { signal });
      if (inlineBytes + bytes.byteLength <= maxInlineBytes) {
        parts.push({
          inlineData: { mimeType: file.mimeType, data: bytes.toString('base64') },
        });
        inlineBytes += bytes.byteLength;
      } else {
        const uploaded = await uploadFile({
          bytes,
          mimeType: file.mimeType,
          displayName: file.name,
          signal,
        });
        parts.push({
          fileData: { mimeType: uploaded.mimeType ?? file.mimeType, fileUri: uploaded.uri },
        });
      }
    }
    return parts;
  }

  async function analyze({ model, prompt, files, maxInlineBytes, signal }) {
    const parts = await buildParts({ prompt, files, maxInlineBytes, signal });
    const data = await generateContent({ model, parts, signal });
    const candidate = data?.candidates?.[0];
    const text = extractText(data);
    if (candidate === undefined) {
      const reason = data?.promptFeedback?.blockReason ?? '响应里没有 candidate';
      throw new GeminiApiError(`Gemini ${model} 没有返回内容：${reason}`, { code: 'NO_CANDIDATE' });
    }
    return {
      model,
      text,
      finishReason: candidate.finishReason ?? null,
      usage: data.usageMetadata ?? null,
    };
  }

  async function generateImage({ model, prompt, files, maxInlineBytes, outputDir, signal, aspectRatio, imageSize, background }) {
    const input = await buildInteractionInput({ prompt, files, maxInlineBytes, signal });
    const responseFormat = {
      type: 'image',
      ...(aspectRatio === undefined ? {} : { aspect_ratio: aspectRatio }),
      ...(imageSize === undefined ? {} : { image_size: imageSize }),
      ...(background === undefined ? {} : { background }),
    };
    const response = await apiFetch(`${base}/v1beta/interactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input, response_format: responseFormat }),
      signal,
      retryServerErrors: false,
    });
    const data = await expectJson(response, `Gemini ${model} 图像生成`);
    const images = interactionContent(data, 'image');
    if (images.length === 0) {
      const reason = redactSecret(data?.error?.message ?? data?.status ?? '响应里没有图像', lastSecret);
      throw new GeminiApiError(`Gemini ${model} 没有返回图像：${reason}`, { code: 'NO_IMAGE' });
    }
    await mkdir(outputDir, { recursive: true });
    const stamp = Date.now();
    const saved = [];
    for (let i = 0; i < images.length; i += 1) {
      const image = images[i];
      const mimeType = image.mime_type ?? image.mimeType ?? 'image/png';
      let bytes;
      if (typeof image.data === 'string') bytes = Buffer.from(image.data, 'base64');
      else if (typeof image.uri === 'string') bytes = await downloadMedia(image.uri, signal);
      if (bytes === undefined) {
        throw new GeminiApiError(`Gemini ${model} 的图像内容里没有 data 或 uri。`, { code: 'NO_IMAGE' });
      }
      const filePath = join(outputDir, `image-${stamp}-${i + 1}${extensionForMime(mimeType)}`);
      await writeFile(filePath, bytes);
      saved.push({ path: filePath, mimeType, bytes: bytes.byteLength });
    }
    return {
      model,
      text: extractInteractionText(data),
      files: saved,
      finishReason: data?.status ?? null,
      usage: data?.usage ?? data?.usage_metadata ?? null,
    };
  }

  async function buildInteractionInput({ prompt, files, maxInlineBytes, signal }) {
    const input = [];
    if (typeof prompt === 'string' && prompt !== '') input.push({ type: 'text', text: prompt });
    for (const file of files) {
      const bytes = await readFile(file.absolutePath, { signal });
      const kind = file.mimeType.startsWith('image/')
        ? 'image'
        : file.mimeType.startsWith('video/')
          ? 'video'
          : file.mimeType.startsWith('audio/')
            ? 'audio'
            : 'document';
      if (bytes.byteLength <= maxInlineBytes) {
        input.push({ type: kind, mime_type: file.mimeType, data: bytes.toString('base64') });
      } else {
        const uploaded = await uploadFile({
          bytes,
          mimeType: file.mimeType,
          displayName: file.name,
          signal,
        });
        input.push({ type: kind, mime_type: uploaded.mimeType ?? file.mimeType, uri: uploaded.uri });
      }
    }
    return input;
  }

  async function downloadMedia(uri, signal) {
    const response = await apiFetch(uri, { signal });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let errorData = null;
      try { errorData = JSON.parse(text); } catch { /* not JSON */ }
      const classified = classifyError(response.status, errorData);
      const message = redactSecret(errorMessageFromText(text), responseSecrets.get(response) ?? lastSecret);
      throw new GeminiApiError(`下载生成文件失败（HTTP ${response.status}）：${message || '未知错误'}`, {
        ...classified,
        status: response.status,
      });
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async function generateVideo({ model, prompt, files, maxInlineBytes, outputDir, signal, aspectRatio, resolution, duration }) {
    const input = await buildInteractionInput({ prompt, files, maxInlineBytes, signal });
    const responseFormat = {
      type: 'video',
      ...(aspectRatio === undefined ? {} : { aspect_ratio: aspectRatio }),
      ...(resolution === undefined ? {} : { resolution }),
      ...(duration === undefined ? {} : { duration }),
    };
    const response = await apiFetch(`${base}/v1beta/interactions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input, response_format: responseFormat }),
      signal,
      // Do not repeat a generation POST after a server error (it may already be billed/running).
      retryServerErrors: false,
    });
    let data = await expectJson(response, `Gemini ${model} 视频生成`);
    let content = interactionContent(data, 'video')[0];
    let polls = 0;
    const PENDING_STATUS = new Set(['queued', 'pending', 'in_progress', 'running']);
    while (
      content === undefined
      && typeof data?.id === 'string'
      && data?.status !== 'completed'
      && (typeof data?.status !== 'string' || PENDING_STATUS.has(data.status))
      && polls < 60
    ) {
      await sleep(2_000);
      const poll = await apiFetch(`${base}/v1beta/interactions/${encodeURIComponent(data.id)}`, { signal });
      data = await expectJson(poll, `Gemini ${model} 视频生成`);
      content = interactionContent(data, 'video')[0];
      polls += 1;
    }
    if (content === undefined) {
      const reason = redactSecret(data?.error?.message ?? data?.status ?? '响应里没有视频内容', lastSecret);
      throw new GeminiApiError(`Gemini ${model} 没有返回视频：${reason}`, { code: 'NO_VIDEO' });
    }
    const mimeType = content.mime_type ?? content.mimeType ?? 'video/mp4';
    let bytes;
    if (typeof content.data === 'string') bytes = Buffer.from(content.data, 'base64');
    else if (typeof content.uri === 'string') bytes = await downloadMedia(content.uri, signal);
    if (bytes === undefined) {
      throw new GeminiApiError(`Gemini ${model} 的视频内容里没有 data 或 uri。`, { code: 'NO_VIDEO' });
    }
    await mkdir(outputDir, { recursive: true });
    const filePath = join(outputDir, `video-${Date.now()}${extensionForMime(mimeType)}`);
    await writeFile(filePath, bytes);
    return {
      model,
      text: extractInteractionText(data),
      files: [{ path: filePath, mimeType, bytes: bytes.byteLength }],
      usage: data?.usage ?? data?.usage_metadata ?? null,
    };
  }

  async function generateMusic({ model, prompt, files, maxInlineBytes, outputDir, signal }) {
    const parts = await buildParts({ prompt, files, maxInlineBytes, signal });
    const data = await generateContent({
      model,
      parts,
      generationConfig: { responseFormat: { audio: { mimeType: 'AUDIO_WAV' } } },
      signal,
    });
    const audio = extractInlineMedia(data).filter((m) => m.mimeType.startsWith('audio/'));
    if (audio.length === 0) {
      const reason = data?.promptFeedback?.blockReason ?? data?.candidates?.[0]?.finishReason ?? '响应里没有音频';
      throw new GeminiApiError(`Gemini ${model} 没有返回音频：${reason}`, { code: 'NO_AUDIO' });
    }
    await mkdir(outputDir, { recursive: true });
    const stamp = Date.now();
    const saved = [];
    for (let i = 0; i < audio.length; i += 1) {
      const item = audio[i];
      const bytes = Buffer.from(item.data, 'base64');
      const filePath = join(outputDir, `music-${stamp}-${i + 1}${extensionForMime(item.mimeType)}`);
      await writeFile(filePath, bytes);
      saved.push({ path: filePath, mimeType: item.mimeType, bytes: bytes.byteLength });
    }
    return {
      model,
      text: extractText(data),
      files: saved,
      finishReason: data?.candidates?.[0]?.finishReason ?? null,
      usage: data.usageMetadata ?? null,
    };
  }

  /** List models visible to this API key (live, paginated). */
  async function listModels({ signal } = {}) {
    const out = [];
    let pageToken;
    for (let page = 0; page < 20; page += 1) {
      const suffix = pageToken === undefined ? '' : `&pageToken=${encodeURIComponent(pageToken)}`;
      const response = await apiFetch(`${base}/v1beta/models?pageSize=1000${suffix}`, { signal });
      const data = await expectJson(response, '列出 Gemini 模型');
      for (const m of Array.isArray(data?.models) ? data.models : []) {
        const id = typeof m?.name === 'string' ? m.name.replace(/^models\//, '') : '';
        if (id === '') continue;
        out.push({
          id,
          displayName: typeof m.displayName === 'string' ? m.displayName : id,
          description: typeof m.description === 'string' ? m.description : '',
          methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [],
          inputTokenLimit: Number.isFinite(m.inputTokenLimit) ? m.inputTokenLimit : null,
          outputTokenLimit: Number.isFinite(m.outputTokenLimit) ? m.outputTokenLimit : null,
        });
      }
      const next = typeof data?.nextPageToken === 'string' && data.nextPageToken !== '' ? data.nextPageToken : undefined;
      if (next === undefined) break;
      pageToken = next;
    }
    return out;
  }

  return { buildParts, analyze, generateImage, generateVideo, generateMusic, listModels };
}
