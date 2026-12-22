# Changelog

本文件记录 dsh-gemini-api 的用户可见变化。格式遵循 Keep a Changelog 的意图；版本遵循 SemVer。

## [1.1.0] - 2026-12-23

- DSH 原生插件设置页（`lib/client.js`，浏览器半部）：向 DSH Web 的 `settings.section` 注册设置页，仅在 Host 提供 profile 级 `gemini-api` 设置命名空间（插件索引 / `dsh plugin add` 安装）时出现；含 Google API 密钥（写 DSH 凭据，只回显已配置状态）、`apiKeyEnv`、`apiBase`、`provider`、`defaultModel`、`models.*`、`outputDir`。
- Host 半部新增 schemastery `Config` schema：上述字段声明为 `.volatile()`；`apply` 改为实时读取（`resolveConfig(unwrapConfig(rawConfig))`），保存后下一次调用生效、无需重启插件；`apiBase` 变动时重建内部 client。
- `package.json` 新增 `./client` 导出与 `dsh.client` 字段；版本 1.1.0。
- 预设级挂载（如掌灯预设的 `gemini-api` 子行）行为不变，不显示 Web 设置页。

## [1.0.0] - 2026-12-22

- 子代理授权边界：只有 `gemini_delegate` 获批启动的子代理可免确认调用直连工具；普通 subagent 直接调用会被拒绝。
- 同意卡新增与模型选项并列的「由智能体自行选择」：沿用发起调用的模型/默认配置；自定义回答「智能体自行选择 / 让智能体来决定」同样识别。
- `gemini_delegate` 的取消路径：调用 signal 中止时立即停止等待、`dispose` 子代理，返回 `ABORTED` 错误并写入账本（4s 隔离实测 + 单测）。
- 错误分类与有界重试：429/402/401/403/404/400/5xx/网络/取消/非 JSON 有稳定 code；429 与安全 GET 可配指数退避，生成 POST 的 5xx 不自动重试。
- 用量账本：默认 `$DSH_HOME/gemini-api/usage.jsonl`，记录成功/拒绝/失败/预算拦截；不含提示词、文件内容或密钥；工具结果附 token 摘要。
- 预算守卫：`budget.enabled` 时按 UTC 日界检查每日次数、每日估算美元、已知单次单价；超限不调用；`usageLog: false` 时 fail-closed。
- 生成参数：图像 `aspect_ratio`/`image_size`/`background`，视频 `aspect_ratio`/`resolution`/`duration`；参数在提问与计费前校验；图像生成迁移 Interactions API。
- 大文件 Files API 实测：27.7MB 视频真实走 upload → ACTIVE → fileData。
- 3D 端到端实测：Gemini 4 子代理写 Blender 脚本并导出有效 GLB（72,692 字节，glTF 2.0）与 STL（192,084 字节，3,840 三角）。
- 生产验收：根级同意卡接受/拒绝/120s pending 均实测；`gemini_delegate` 在生产掌灯会话经 UI 同意返回子代理结果（41.0s，账本 `stopReason: completed`）；取消路径 4s 实测返回 `ABORTED`。
- 发布基础：README/配置参考/DETAIL/SECURITY/CHANGELOG/兼容性说明；GitHub Actions 质量门；NixKits 薄封装同步。

## [0.1.0] - 2026-12-21

- 初始版本：`gemini_analyze`、`gemini_generate`、`gemini_delegate` 三个工具与 `gemini-multimodal` 技能。
- 用户同意提问（`askTimed`，120s pending 不发送）；自定义回答支持「同意」与模型简称。
- 默认模型：`gemini-4-neon`、`gemini-nano-banana-3`、`gemini-omni-1.2-flash`、`lyria-4`。
