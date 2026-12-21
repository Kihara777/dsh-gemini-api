# Gemini API 多模态委派

本插件把 DeepSeek 不擅长的多模态任务交给 Google Gemini / AI Studio，并在每次主代理调用前请求用户同意。

## 工具

- **`gemini_analyze`** — 直连 Gemini 原生 API 理解文本 + 图片/音频/视频/PDF/文档。默认 `gemini-4-neon`，可选 `gemini-4-hydrogen` / `gemini-4-carbon`。音频、视频、PDF 走 `inlineData`（≤18 MiB）或 Files API。
- **`gemini_generate`** — 直连生成模型保存资产到会话工作区：`image` 用 `gemini-nano-banana-3`，`video` 用 `gemini-omni-1.2-flash`（Interactions API），`music` 用 `lyria-4`（`generateContent`）。返回绝对路径。
- **`gemini_delegate`** — 询问用户选择 Gemini 4 模型后，启动 DSH 子代理（`provider: spawn`，`agentOptions: {provider: 'google', model: 'gemini-4-neon', reasoningEffort: 'high'}`），等待其最终答复。子代理继承同一预设，可使用 `gemini_analyze` / `gemini_generate`、`read_image`、文件工具与 `bash`；**3D 模型**由子代理写 Blender 脚本并导出 STL/GLB。

内置技能 `gemini-multimodal` 说明何时使用哪条路径、如何处理用户拒绝、以及结果评估清单。

## 同意与隐私

主代理调用工具时，工具通过 `ctx.userQuestions.ask` 提问并列出即将发送到 Google 的文件。跳过或拒绝不会发送任何内容。只有经 `gemini_delegate` 获批启动的子代理在调用原生工具时不再重复提问；普通子代理直接调用会被拒绝。

## 已知限制

- Gemini 4 聊天模型输出只有文本；没有原生 text-to-mesh 生成。
- Veo 3.1 预览模型已于 2026-10-22 在 Gemini API 关停，视频默认使用 `gemini-omni-1.2-flash`。
- 需要 `GOOGLE_API_KEY` 凭据与可用的 Google 模型路由；限流（429）与预付余额耗尽（402）会如实作为工具错误返回。
- 生成产物的目录由 `outputDir` 配置（默认 `gemini-output`，相对会话工作目录）。
