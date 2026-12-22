# 维护日志

## 2026-12-23T07:36:28+09:00

**摘要**：DSH 原生插件设置页（volatile Config + Web 表单 + 凭据密钥）

- Host：新增 schemastery `Config` schema；`provider`/`apiKeyEnv`/`apiBase`/`defaultModel`/`models`/`outputDir`/`budget` 为 `.volatile()`，`apply` 使用实时读取的配置视图；`apiBase` 变化时重建内部 client；`unwrapConfig` 读取 Cordis Volatile 引用。
- Client：`lib/client.js` 注册 `settings.section` 设置页（仅在 Host 提供 profile 级 `gemini-api` 命名空间时显示），字段经 `configForms` 原子保存；API 密钥经 `credentials.set/unset` 写入 DSH 凭据；`package.json` 新增 `./client` 导出与 `dsh.client`。
- 预设级挂载（掌灯 `gemini-api` 子行）行为不变；只有插件索引 / `dsh plugin add` 的 profile 级安装显示设置页（按安装方式决定兼容性）。
- 判据：纯 dsh 0.3.0-rc.4 的临时 DSH_HOME 安装本地 bundle → Web 插件详情页出现设置表单；改 `defaultModel` + 填密钥保存后 profile patch、`settings/describe`、`credentials/describe` 均反映；单测 70 项全绿。

## 2026-12-21（产品化）

**摘要**：授权边界、错误/重试、用量与预算、生成参数、发布基础

- 同意：根级改用 `askTimed`（`exec.callId` + 120s，pending 不外发）；自定义回答支持「同意」与模型简称；只有 `gemini_delegate` 获批启动的子代理可免二次确认。
- 错误与可靠性：429/QUOTA_EXCEEDED、402、401/403、404、400、5xx、网络、取消、非 JSON 稳定 code；429 与安全 GET 有界指数退避；生成 POST 的 5xx 不自动重试。
- 观测与预算：JSONL 用量账本（默认 `$DSH_HOME/gemini-api/usage.jsonl`）；`budget.enabled` 每日次数/估算美元/已知单次单价拦截；美元为估算非账单。
- 生成参数：图像 `aspect_ratio`/`image_size`/`background`、视频 `aspect_ratio`/`resolution`/`duration`；图像迁移 Interactions API；真实 API 验证产物尺寸与时长。
- 发布基础：README/DETAIL/SECURITY/CHANGELOG/兼容性说明、GitHub Actions 质量门；**决定暂不发布 npm**，渠道为 GitHub 源码 + NixKits 薄封装。
- 单测 58 项全绿。

## 2026-12-21

**摘要**：初始版本——多模态委派插件与内置技能

- 新增三个工具：`gemini_analyze`（直连 Gemini 原生 API 理解文本/图片/音频/视频/PDF）、`gemini_generate`（Nano Banana 3 图像 / `gemini-omni-1.2-flash` 视频 / `lyria-4` 音乐）、`gemini_delegate`（用户同意后启动 `google/gemini-4-neon` 子代理并等待结果）。
- 内置 `gemini-multimodal` 技能：触发条件、工具选择、用户同意/拒绝处理与结果评估清单。
- 用户同意通过 `ctx.userQuestions.ask` 完成；子代理内调用不重复提问，拒绝不会外发文件。
- 大文件通过 Files API；`429`/`402`/`401`/`403` 有稳定错误码；API key 只从 DSH 凭据服务读取。
- 单元测试覆盖授权、直连请求体、Files API、图像/视频/音乐生成与子代理参数。
