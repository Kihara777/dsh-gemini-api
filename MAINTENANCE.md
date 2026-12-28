# 维护日志

## 2026-12-28

**摘要**：模型介绍补全与确认框折叠（定位 / 花销 / 状态 / 模态；分组目录；默认折叠过时模型）

- 元数据：`MODEL_PROFILES` + `describeModelById`（`lib/config.js`）统一生成「特色 + 花销 + 状态 + 输入模态」；价格只读 `DEFAULT_PRICING`（Gemini 4 四档与 `lyria-4`），其它写「价格未在插件登记，以 Google 官方价目为准」（官方价目参考 https://ai.google.dev/gemini-api/docs/pricing ，2026-12-28 检索）；状态规则：4 代为当前代、3.x 及以下旧代过时、4 代带 preview 标预览版、`-latest` 为滚动别名、`gemini-4-argon` 已弃用、转写/live/机器人/生成/嵌入族标不适用。
- `gemini_models` 输出分组（推荐当前代 / 较旧过时 / 不适用或不推荐）+ 上下文输入/输出上限 + 折叠后只传 1–3 个 candidates 的指示。
- 确认框：无 candidates 时默认折叠过时/非推荐（preferred 即使是过时模型也保留并标注）；显式 candidates/model 含过时模型保留并加「【过时】」；`gemini_generate` 开始生成说明加入生成模型定位与花销。
- 工具 description 与 `gemini-multimodal` 技能同步：先按任务折叠过时与不满足需求（模态 / 上下文 / 价格）的模型，再传 1–3 个 candidates；说明选项已含特色与花销。
- 判据：`node --test test/*.test.mjs` 83 项全绿（新增 `test/models.test.mjs` 5 项 + register 4 项）；README / DETAIL / COMPATIBILITY / CHANGELOG 同步。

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
