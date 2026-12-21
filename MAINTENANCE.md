# 维护日志

## 2026-12-21

**摘要**：初始版本——多模态委派插件与内置技能

- 新增三个工具：`gemini_analyze`（直连 Gemini 原生 API 理解文本/图片/音频/视频/PDF）、`gemini_generate`（Nano Banana 3 图像 / `gemini-omni-1.2-flash` 视频 / `lyria-4` 音乐）、`gemini_delegate`（用户同意后启动 `google/gemini-4-neon` 子代理并等待结果）。
- 内置 `gemini-multimodal` 技能：触发条件、工具选择、用户同意/拒绝处理与结果评估清单。
- 用户同意通过 `ctx.userQuestions.ask` 完成；子代理内调用不重复提问，拒绝不会外发文件。
- 大文件通过 Files API；`429`/`402`/`401`/`403` 有稳定错误码；API key 只从 DSH 凭据服务读取。
- 单元测试覆盖授权、直连请求体、Files API、图像/视频/音乐生成与子代理参数。
