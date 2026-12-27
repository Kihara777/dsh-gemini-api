# Gemini API 多模态委派（实现细节）

本插件把 DeepSeek 不擅长的多模态任务交给 Google Gemini / AI Studio，并在每次主代理调用前请求用户同意。本文件是实现细节；安装、配置与参数表见 [README](../README.md)。

## 工具

- **`gemini_analyze`** — 直连 Gemini 原生 API 理解文本 + 图片/音频/视频/PDF/文档。默认 `gemini-4-neon`，可选 `gemini-4-hydrogen` / `gemini-helium` / `gemini-4-carbon`。音频、视频、PDF 走 `inlineData`（≤18 MiB）或 Files API（上传 → 轮询 ACTIVE → `fileData`）。
- **`gemini_generate`** — 直连生成模型保存资产到会话工作区：`image` 用 `gemini-nano-banana-3`（Interactions API），`video` 用 `gemini-omni-1.2-flash`（Interactions API，带原生音频），`music` 用 `lyria-4`（`generateContent`）。返回绝对路径；图像/视频参数先校验再提问与透传。
- **`gemini_delegate`** — 询问用户选择 Gemini 4 模型后，启动 DSH 子代理（`provider: spawn`，`agentOptions: {provider: 'google', model: 'gemini-4-neon', reasoningEffort: 'high'}`），等待其最终答复后 `dispose`。子代理继承同一预设，可使用 `gemini_analyze` / `gemini_generate`、`read_image`、文件工具与 `bash`；**3D 模型**由子代理写 Blender 脚本并导出 STL/GLB。

内置技能 `gemini-multimodal` 说明何时使用哪条路径、如何处理用户拒绝、以及结果评估清单。

## 同意与授权

- 主代理调用时，工具通过 `ctx.userQuestions.askTimed({questions:[…], agent, signal}, exec.callId, 120_000)` 提问并列出即将发送到 Google 的文件、模型选项、「由智能体自行选择」与「不调用 Gemini」。选「由智能体自行选择」时沿用本次调用的模型/默认配置。
- 跳过、选择不调用、无法识别的回答记为拒绝；120 秒无人回答记为 `pending`，不调用、不发送文件。自定义回答写「同意」或模型简称/模型 id 也接受。
- `gemini_delegate` 预分配 `childId` 并在 activation 存活期间登记为 approved；只有该子代理可免二次确认调用直连工具，其它 subagent 调用会被明确拒绝。子代理不能再委派 Gemini 子代理。

## 请求与可靠性

- 鉴权：`x-goog-api-key` 请求头；密钥只从 `resolveCredentialRef` 解析，不写日志。
- 错误码：`RATE_LIMITED` / `QUOTA_EXCEEDED`（429）、`CREDITS_EXHAUSTED`（402）、`AUTH`（401/403）、`MODEL_NOT_FOUND`（404）、`BAD_REQUEST`（400）、`SERVER_ERROR`（5xx）、`NETWORK_ERROR`、`ABORTED`、`BAD_RESPONSE`、`MISSING_CREDENTIAL`、`NO_IMAGE`/`NO_VIDEO`/`NO_AUDIO`。
- 重试：`retry.maxRetries` / `baseDelayMs` / `maxDelayMs`（默认 2 / 1000 / 15000，指数退避）。429 与安全 GET/上传开始请求重试；`generateContent` 与 Interactions 生成 POST 的 5xx 不重试，避免重复计费。
- 取消：`AbortSignal` 贯穿 fetch、退避等待、轮询与 delegate；delegate 的调用 signal 中止时会立即停止等待、`dispose` 子代理，返回 `ABORTED` 错误并写入账本。

## 账本与预算

- 每次调用（成功、拒绝、失败、预算拦截）追写一行 JSON 到 `usageLog`（默认 `$DSH_HOME/gemini-api/usage.jsonl`）：时间、工具、模型、kind、文件量、耗时、状态、tokens、参数、产物路径、估算美元、错误码/状态码。不写提示词、文件内容或密钥。
- `budget.enabled` 时，调用前读账本（UTC 日界）检查每日次数、每日估算美元与已知单次单价；超限不提问、不发文件。`usageLog: false` 且预算开启时 fail-closed。
- `estimatedCostUsd` 是估算不是账单；内置 Gemini 4 三档与 `lyria-4` 单价，图像/视频模型单价需在 `budget.pricing` 中配置，未知单价记 `null`。

## 已知限制

- Gemini 4 聊天模型输出只有文本；没有原生 text-to-mesh 生成。
- Veo 3.1 预览模型已于 2026-10-22 在 Gemini API 关停，视频默认使用 `gemini-omni-1.2-flash`。
- 需要 `GOOGLE_API_KEY` 凭据与可用的 Google 模型路由；`gemini_delegate` 需要 DSH 的 `llm-pi-ai` google 提供方。
- 生成产物的目录由 `outputDir` 配置（默认 `gemini-output`，相对会话工作目录）。
