# 兼容性与弃用跟踪

## 已验证环境

- DSH：`0.3.0-rc.4`（2026-12-22，生产掌灯会话；升级后插件仍加载且生成参数代码生效）；`0.2.3-alpha.2`（2026-12-21，生产掌灯会话 + 隔离 dsh 路由探针）。
- Node.js：`>=24`（官方 24.22.x）。
- 宿主路由：`llm-pi-ai` 的 `google` 提供方（`agentOptions: {provider: 'google', model: 'gemini-4-neon', reasoningEffort: 'high'}`）。
- 认证：`GOOGLE_API_KEY`（可经 `apiKeyEnv` 改名）。

## 依赖的外部接口

| 能力 | 模型 id | 接口 | 关键字段 |
|---|---|---|---|
| 分析 | `gemini-4-neon` / `hydrogen` / `helium` / `carbon` | `POST /v1beta/models/{model}:generateContent` | `contents[].parts[]`、`usageMetadata` |
| 大文件上传 | — | `POST /upload/v1beta/files` + PUT + 轮询 `GET /v1beta/files/{name}` | `x-goog-upload-url`、`fileData.fileUri` |
| 图像生成 | `gemini-nano-banana-3` | `POST /v1beta/interactions` | `response_format.type=image`，`aspect_ratio`、`image_size`、`background` |
| 视频生成 | `gemini-omni-1.2-flash` | `POST /v1beta/interactions` + 轮询 `GET /v1beta/interactions/{id}` | `response_format.type=video`，`aspect_ratio`、`resolution`、`duration` |
| 音乐生成 | `lyria-4` | `POST /v1beta/models/lyria-4:generateContent` | `generationConfig.responseFormat.audio.mimeType=AUDIO_WAV` |

## 定期核对清单

- [ ] 默认模型 id 仍可用：用最小真实调用测 `gemini-4-neon`、`gemini-nano-banana-3`、`gemini-omni-1.2-flash`、`lyria-4`；失败时先看是否模型弃用。
- [ ] Interactions 响应字段是否仍是 `steps[].content[].type=image|video` 且带 `data`/`uri`、`mime_type`。
- [ ] `response_format` 的 `aspect_ratio`、`image_size`、`background`、`resolution`、`duration` 枚举值是否变化。
- [ ] `generateContent` 的 `usageMetadata` 与 Interactions 的 `usage` 字段是否仍是当前两种形状（`promptTokenCount`/`candidatesTokenCount` 与 `total_input_tokens`/`total_output_tokens`）。
- [ ] DSH 的 `askTimed`、`subagents.startActivation`、`resolveCredentialRef` 签名是否变化（看发布说明与 `dsh-plugin` 类型）。
- [ ] 弃用模型（例如 Veo 3.1 预览于 2026-10-22 在 Gemini API 关停）是否影响默认值；更新 `DEFAULT_MODELS`、README 与 NixKits 文档。
- [ ] 价格与模型代际：`MODEL_PROFILES` / `DEFAULT_PRICING` 与 [Google 官方价目](https://ai.google.dev/gemini-api/docs/pricing)（2026-12-28 检索）是否仍一致；`gemini_models` 的分组（当前代推荐 / 旧代过时 / 不适用）与 `gemini-4-argon` 等弃用状态是否需要更新。

## 配置覆盖（不改代码的应对）

- `models.*` 与 `allowedModels`：换默认模型/可选模型。
- `apiBase`：换兼容端点（测试或代理）。
- `maxInlineBytes`、`retries`、`timeouts`、`budget.pricing`：按环境调整。
- 上游接口形状若变化，先加契约夹具与单测，再用真实 API 冒烟；不要只改默认值。

## 最近一次核对

- 2026-12-21：图像从 legacy `generateContent` 迁到 Interactions API；真实调用验证 `16:9`/`2K` → 2720×1530；视频 `9:16`/`720p`/`4s` → 720×1280、4.03s；大文件 27.7MB 走 Files API 成功。
- 2026-12-22：DSH 升级到 `0.3.0-rc.4` 后，运行树 `911dm…` 的插件仍包含 `redactSecret` 与生成参数代码；NixKits `check-preset-derivation` 的 standard id 快照随之更新（`tool-office` → `tool-document`）。
