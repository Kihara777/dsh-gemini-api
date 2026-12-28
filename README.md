# dsh-gemini-api

DeepSeek Harness（DSH）的多模态委派插件：当 DeepSeek 在多模态任务（截图/图片、音频、视频、PDF/文档、3D 模型等）上不够可靠时，把任务交给 Google Gemini / AI Studio 处理，并在用户同意后调用。当前版本 `1.1.0`。

插件提供四个工具与一份内置技能：

| 工具 | 作用 | 路径 |
|---|---|---|
| `gemini_analyze` | 理解文本 + 图片/音频/视频/PDF/文档 | 插件直连 Gemini 原生 API（默认 `gemini-4-neon`） |
| `gemini_generate` | 生成图像 / 视频 / 音乐 | 直连 Google AI Studio 生成模型（`Nano Banana 3` / `gemini-omni-1.2-flash` / `lyria-4`），产物保存到工作区 |
| `gemini_delegate` | 多步多模态任务、3D 模型（Blender 脚本） | 先向用户请求同意，再启动 DSH 子代理（`google/gemini-4-neon`，high），等待最终结果 |
| `gemini_models` | 实时拉取 Gemini 模型列表并分组（推荐当前代 / 较旧过时 / 不适用或不推荐），每项带定位、花销、状态与输入模态 | `/v1beta/models`；主 session 按任务折叠后只把 1–3 个 id 作为 `candidates` 传进确认框 |

内置技能 `gemini-multimodal` 指导主代理何时触发、如何选择工具、确认与隐私、结果评估（不得盲信 Gemini 的观察）。

模型备选是动态的：`gemini_models` 从 API 拉实时列表并按状态分组——**推荐（当前代）**、**较旧（过时，默认折叠）**、**不适用于本任务 / 不推荐**（转写 / live / 机器人 / 滚动别名 / 已弃用 / 预览版）——每项带定位（擅长什么）、花销（每百万 token 输入/输出 USD，未登记时明确写「价格未在插件登记，以 Google 官方价目为准」）、状态与输入模态。主 session 按本次任务需求折叠掉过时与不满足需求（模态不支持、上下文不够、价格超预算等）的模型，只把合适的 1–3 个 id 通过 `candidates` 交给确认框；确认框选项的说明就是特色 + 花销，对模型一无所知的用户也能照说明选。不传 `candidates` 时默认只列 `allowedModels` 中的当前代推荐（过时模型默认折叠）；显式传入的 `candidates` 或 `model` 若含过时模型，仍保留该选项并标注「过时」。用户在确认框里自己写回答（未选选项）时不算同意：工具返「还不是同意」，主 session 先分析，再带 `confirmed: true` 重呼，弹出「确认执行」框二次确认后才发送。

文档：[实现细节](docs/DETAIL.md) · [安全说明](SECURITY.md) · [兼容性与弃用跟踪](docs/COMPATIBILITY.md) · [变更日志](CHANGELOG.md) · [维护日志](MAINTENANCE.md)。

## 安装

### 从 GitHub 源码安装

```bash
dsh plugin --profile web add github:Kihara777/dsh-gemini-api
```

卸载：`dsh plugin --profile web remove @kihara777/dsh-gemini-api`。

### 声明式安装（NixOS / NixKits）

```nix
{
  nixkits.dsh.plugins.packages = [{
    package = pkgs.dsh-gemini-api;
    id = "gemini-api";
    name = "@kihara777/dsh-gemini-api";
  }];
}
```

本机掌灯模式使用**预设级挂载**：NixKits 注入包（profile 行设 `config = { enabled = false; }`），Kitsunome 的 `presets/lampkeeper/overlay.yml` 再以 `config = { enabled = true; }` 挂进掌灯预设，工具与技能只在掌灯会话出现。

### 发布渠道决定

当前发布渠道是 **GitHub 源码（`dsh plugin add github:…`）+ NixKits 薄封装**；**暂不发布 npm**。原因：DSH 插件以 bundle patch 与 GitHub 安装为主，npm 发布需要额外的 registry 账号与版本流程，当前不增加这条维护面；等公开发布需求出现时再单独立项决定。该决定记录在 [维护日志](MAINTENANCE.md) 与本文件中。

## 凭据

插件从 DSH 凭据存储解析 `GOOGLE_API_KEY`（可通过 `apiKeyEnv` 改名）。密钥不会写进配置，也不会出现在错误消息里。

所需的 Gemini 模型路由由 DSH 的 `llm-pi-ai` 提供方提供（`provider` 默认 `google`），子代理使用的正是这条路由。

## DSH Web 原生设置

通过插件索引或 `dsh plugin add` 作为 **profile 级插件行**安装后，打开 **插件 → Gemini API** 的详情页（或 **设置** 侧栏）就能看到本插件的原生设置页（`settings.section`）：

- **Google API 密钥**：写入 DSH 凭据存储（当前 `apiKeyEnv` 引用名，默认 `GOOGLE_API_KEY`），写入后只回显是否已配置、不回传明文，可一键清除。
- **可热更新的配置**：`apiKeyEnv`、`apiBase`、`provider`、`defaultModel`、`models.*`、`outputDir`（以及 `budget.*`）；保存写入当前 profile 的 `cordis.patch.yml`，并由 Loader 原地更新 volatile 引用，下一次调用生效，无需重启插件。
- 普通字段（`enabled`、`allowedModels`、`timeouts`、`retry`、`usageLog`、`maxInlineBytes`）不在表单里，仍走配置文件；改它们会重启插件。

**预设级挂载**（例如 Kitsunome 掌灯预设里的 `gemini-api` 子行）不显示设置页：DSH 的原生设置命名空间只认 profile 级插件行，预设子行沿用预设中的 `config`，行为与之前一致。

## 配置

插件行可以带 `config`：

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | `false` 时插件不注册工具/技能（用于 profile 注入行的关闭开关） |
| `provider` | `google` | DSH `llm-pi-ai` 的子代理提供方 id |
| `apiKeyEnv` | `GOOGLE_API_KEY` | 凭据引用名 |
| `apiBase` | `https://generativelanguage.googleapis.com` | Gemini API 根地址 |
| `defaultModel` | `gemini-4-neon` | `gemini_delegate` / 默认分析的模型 |
| `allowedModels` | `gemini-4-neon`、`gemini-4-hydrogen`、`gemini-helium`、`gemini-4-carbon` | 提问时提供的模型选项 |
| `models.analyze` / `models.delegate` | `gemini-4-neon` | 直接分析与子代理的模型 |
| `models.image` / `models.video` / `models.music` | `gemini-nano-banana-3` / `gemini-omni-1.2-flash` / `lyria-4` | 生成模型 |
| `maxInlineBytes` | 18 MiB | 小于此值的文件走 `inlineData`，更大走 Files API |
| `outputDir` | `gemini-output` | 生成产物在会话 cwd 下的默认目录 |
| `timeouts.analyze` / `generate` / `delegate` | 5 / 20 / 15 分钟 | 工具调用超时 |
| `retry.maxRetries` / `baseDelayMs` / `maxDelayMs` | 2 / 1000 / 15000 | 429 与可安全重试请求的有界指数退避 |
| `usageLog` | `$DSH_HOME/gemini-api/usage.jsonl` | 调用账本 JSONL；设为 `false` 可关闭 |
| `budget.enabled` | `false` | 开启调用前预算闸门（需 `usageLog`） |
| `budget.maxCallsPerDay` / `maxEstimatedUsdPerDay` / `maxEstimatedUsdPerCall` | 0 / 0 / 0 | 每日次数、每日估算美元、已知单次单价上限；0 为不限 |
| `budget.pricing` | 内置 Gemini 4 三档与 `lyria-4` | 单价表（`inputPerMillionUsd`/`outputPerMillionUsd`/`perRequestUsd`），生成模型按你的账单补 |

其中 `provider`、`apiKeyEnv`、`apiBase`、`defaultModel`、`models`、`outputDir`、`budget` 是 `.volatile()` 字段（DSH Web 设置页可热改）；其余是普通配置字段，改后由 Loader 重启插件生效。

模型选择指南：默认 `gemini-4-neon`（编码与 agentic 主力：写代码、调用工具、多步骤任务，快；输入 $3 / 输出 $15 每百万 token）；日常省钱用 `gemini-4-hydrogen`（$1.50 / $7.50）或 `gemini-helium`（轻量高速档，$1.50 / $7.50，2026-12 起接替 Hydrogen 定位）；最难的任务用 `gemini-4-carbon`（$4 / $20）。其它模型（旧代、滚动别名、生成模型等）的价格未在插件登记，以 [Google 官方价目](https://ai.google.dev/gemini-api/docs/pricing) 为准（2026-12-28 检索），可在 `budget.pricing` 自行登记。不要使用已弃用的 `gemini-4-argon` 或 `Pro/Flash/Flash-Lite Latest` 滚动别名。

## 多模态边界（很重要）

- **Gemini 4 聊天模型**（`gemini-4-neon/hydrogen/carbon`、`gemini-helium`）接受 Text、Image、Video、Audio、Documents（PDF/Office/OpenDocument）输入，**输出只有 Text**；没有原生 text-to-3D/mesh 能力。
- **DSH 的模型层只有 text/image 两种输入块**，所以音频/视频/PDF 等由本插件直连 Gemini 原生 API，而不是交给 DSH 的模型路由。
- **3D 模型**请用 `gemini_delegate`：Gemini 4 没有原生 text-to-mesh API，子代理应写 Blender（本机 PATH 上有 `blender`）或 Three.js 脚本并导出 STL/GLB。Genie 4 生成的是不可导出的实时世界，不是网格。
- **图像生成**用 `gemini-nano-banana-3`（Nano Banana 3，Interactions API，支持图像编辑）；**视频**用 `gemini-omni-1.2-flash`（Interactions API，带原生音频；Veo 3.1 预览模型已于 2026-10-22 在 Gemini API 关停）；**音乐**用 `lyria-4`（`generateContent`）。

## 生成参数

`gemini_generate` 的常用参数会先校验、再随请求透传；错配参数在提问与计费之前报错。产物元数据会写入返回文本与账本 `parameters`。

| kind | 参数 | 可用值 |
|---|---|---|
| `image` | `aspect_ratio` | `1:1`、`3:2`、`2:3`、`3:4`、`4:3`、`1:4`、`4:1`、`4:5`、`5:4`、`1:8`、`8:1`、`9:16`、`16:9`、`21:9` |
| `image` | `image_size` | `1K`、`2K`、`4K`（默认 `1K`） |
| `image` | `background` | `opaque`、`transparent` |
| `video` | `aspect_ratio` | `16:9`、`9:16` |
| `video` | `resolution` | `720p`（默认）、`1080p` |
| `video` | `duration` | `3`–`15` 整秒，写成 `"5s"` 或 `5`；默认视频模型 `gemini-omni-1.2-flash` 支持 3–15 秒 |
| `music` | — | 风格/长度通过 prompt 描述；当前固定请求 WAV |

## 3D 示例任务

Gemini 4 没有原生 text-to-mesh；3D 走 `gemini_delegate` 子代理写 Blender 脚本并导出文件。一个实测过的任务模板：

```
用 Blender 的 Python API 建一个带绿色小梗的卡通橙子，后台运行 Blender，
把 GLB 和 STL 都导出到 <工作目录>/gemini-3d-test/，确认文件存在且非空，
最后回报路径与字节数。用 bash 自行完成，不要问问题。
```

2026-12-22 隔离 dsh 实测（`google/gemini-4-neon`，high）产出 `orange.glb`（72,692 字节，glTF 2.0，3 节点）与 `orange.stl`（192,084 字节，二进制 STL，3,840 三角）。

## 同意与隐私

- 主代理（root）调用任一工具时，工具通过 `ctx.userQuestions.askTimed(..., exec.callId, 120s)` 弹出确认问题：列出将发送给 Google AI Studio 的文件、模型选项、「由智能体自行选择」与「不调用 Gemini」。选「由智能体自行选择」表示沿用发起调用时选定的模型/默认配置（不会改成别的模型）；跳过、选择不调用或无法识别的回答都会被当作拒绝；**120 秒无人回答记为 pending，不调用、不发送文件**。自定义回答里写「同意」或点名模型也被接受。
- 子代理调用 `gemini_analyze` / `gemini_generate` 时不再重复弹窗：`gemini_delegate` 已在父级取得用户同意。**只有经 `gemini_delegate` 获批启动的子代理**能免确认调用；普通子代理直接调用会被拒绝。子代理不能再委派 Gemini 子代理。
- 文件会离开本机发送到 Google，并可能产生费用；只发送完成任务所必需的文件。

## 错误与限流

- 状态映射：429 → `RATE_LIMITED`（Interactions 的 `quota_exceeded` 映射为 `QUOTA_EXCEEDED`）；402（预付余额耗尽）→ `CREDITS_EXHAUSTED`；401/403 → `AUTH`；404 → `MODEL_NOT_FOUND`；400 → `BAD_REQUEST`；5xx → `SERVER_ERROR`；网络失败 → `NETWORK_ERROR`；取消 → `ABORTED`；成功但非 JSON → `BAD_RESPONSE`；缺凭据 → `MISSING_CREDENTIAL`。
- 429 与可安全重试的 GET/上传开始请求按 `retry` 做有界指数退避；`generateContent` 与 Interactions 的生成 POST 遇到 5xx 不自动重试（避免重复计费）；402 与其它 4xx 不重试。
- 工具把错误如实返回给模型，不会静默换成别的模型。`GeminiApiError` 带 `code`、`status`、`retryable`。
- 视频生成等长任务有独立超时；`gemini_delegate` 等待子代理结算后释放它，非 `completed` 的停止原因会写进返回文本。

## 用量账本

每次调用（成功、拒绝、失败、预算拦截）追写一行 JSON 到 `usageLog`：时间、工具、模型、kind、文件数量与字节数、耗时、状态、tokens（若返回）、估算美元（若可估算）、产物路径、错误码/状态码。不写文件内容、提示词或密钥。写入失败不会中断已发生的调用，但会在日志里留 warning。

## 预算守卫

`budget.enabled: true` 时，每次调用前读取账本（UTC 日界）检查：今日调用数、今日估算花费、已知单次单价是否超限；超限直接返回提示，不向用户提问、不发送文件、不调用 API。生成的 `estimatedCostUsd` 是**估算，不是账单**；`inputPerMillionUsd` / `outputPerMillionUsd` 按返回的 tokens 事后计入，`perRequestUsd` 可按单次预检。内置单价只覆盖 Gemini 4 三档与 `lyria-4`，图像/视频模型请按你的账单在 `budget.pricing` 中配置；未知单价记为 `null` 且不会凭估算拦截。开启预算但 `usageLog: false` 会 fail-closed（所有调用被拦截并提示原因）。

## 故障排查

| 现象 | 先看什么 |
|---|---|
| `MISSING_CREDENTIAL` / `AUTH` | DSH 凭据里是否有 `GOOGLE_API_KEY`（或 `apiKeyEnv` 指定的名字）；不要把密钥贴到 issue/日志 |
| `RATE_LIMITED` / `QUOTA_EXCEEDED` | 429 已按 `retry` 有界重试；仍失败时降低频率或检查配额 |
| `CREDITS_EXHAUSTED` | 402 是预付余额不足，不重试；充值后再试 |
| 同意卡没出现 / 120 秒后 pending | 发起调用时 Web UI 必须在线；pending 未调用、未外发，可重新发起 |
| `子代理不能再委派` / 普通子代理被拒绝 | 正常边界：只有 `gemini_delegate` 启动的子代理可免二次确认；3D 也走 `gemini_delegate` |
| 工具不在会话里 | 检查 profile/preset 的 `cordis.patch.yml` 是否包含 `gemini-api`，重启 dsh；NixKits 路线确认 `config.enabled` 与 lampkeeper overlay |
| 大文件失败 | 超过 `maxInlineBytes` 会走 Files API；确认网络允许上传与轮询，查看错误码（`UPLOAD_TIMEOUT`/`BAD_RESPONSE`） |
| 图像/视频参数 400 | 参数在提问前已校验；仍 400 时核对 `docs/COMPATIBILITY.md` 的模型与枚举值 |
| 预算拦截 | 查看 `usageLog` 当日记录与 `budget` 配置；预算开启但 `usageLog: false` 会 fail-closed |
| 子代理模型不可用 | 检查 DSH `llm-pi-ai` 的 google 提供方与 `GOOGLE_API_KEY`；不要静默改用别的模型 |

## 开发

纯 ESM JavaScript，无运行时 npm 依赖（peer 包由宿主 DSH 树解析）。测试用 Node 内置测试运行器：

```bash
node --test test/*.test.mjs
```

GitHub Actions（`.github/workflows/ci.yml`）在 push/PR 上跑：单测、`node --check` 语法检查、`npm pack --dry-run` 产物清单；真实付费 API 不进 CI。

## 质量门

- 单测：`node --test test/*.test.mjs`（当前 83 项）。
- 语法：`node --check lib/*.js`。
- 产物：`npm pack --dry-run` 检查 `files` 白名单（含 lib/skills/locale/docs/CHANGELOG）。
- 真实 API 冒烟：手动运行 `GOOGLE_API_KEY=… node scripts/smoke-real.mjs --all`（默认只测文本分析；`--image`/`--video`/`--music` 按需勾选；`--all` 全跑并写入 `gemini-smoke/`）；不进 CI。Files API、子代理路由与界面同意仍需单独冒烟，结果写入日记/维护日志。

## 兼容性

- 已在 DSH `0.3.0-rc.4`（2026-12-22）与 `0.2.3-alpha.2`（2026-12-21）上验证；Node.js `>=24`。
- 依赖 DSH 的 `askTimed`、`subagents.startActivation`、`resolveCredentialRef` 与 `llm-pi-ai` 的 google 提供方；升级 DSH 后先看 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) 的核对清单。
- 模型/接口弃用与配置覆盖方式也在该文件；遇到上游变化先补测试与真实冒烟，再改默认值。

## 许可

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

MITNC-1.1（MIT + No Capture License，见 [`LICENSE`](LICENSE)）。维护日志与安全说明见 `MAINTENANCE.md` / `SECURITY.md`（随版本更新）。
