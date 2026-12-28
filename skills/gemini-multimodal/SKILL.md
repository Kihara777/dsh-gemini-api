# Gemini 多模态委派（gemini-multimodal）

当当前模型在**多模态任务**上不可靠时使用本技能：读截图/图片的细节、理解音频/视频/PDF/文档，或生成图像/视频/音乐/3D 模型。普通文本任务不要调用。

## 工具怎么选

- `gemini_analyze` —— 直接调用 Gemini 原生 API 理解文件（图片、音频、视频、PDF、文档，也能处理纯文本提示词）。适合一次性的「看清楚/提取/翻译/总结」。
- `gemini_generate` —— 直接调用生成模型生成 **image / video / music** 资产，产物保存到工作区并返回路径。image 可带 `aspect_ratio` / `image_size`（1K/2K/4K）/ `background`；video 可带 `aspect_ratio`（16:9/9:16）/ `resolution`（720p/1080p）/ `duration`（3–15 整秒，如 `"5s"`）；错配参数会在提问前报错。先检查返回的路径确实存在。
- `gemini_models` —— 实时拉 Gemini 模型列表（够新→名字排序，每项带擅长/定价说明）。先用它做初筛，把选出的 id 作为 `candidates` 传给上面的工具；确认框会把每个候选带说明列出来。
- `gemini_delegate` —— 先向用户展示任务与文件并请求同意，再启动 **DSH Gemini 4 子代理**（默认 `google/gemini-4-neon`，high）。子代理继承本预设，能用 `gemini_analyze` / `gemini_generate`、`read_image`、读写文件与 `bash`。**只有经 `gemini_delegate` 获批启动的子代理**可免再次确认调用原生工具；其它子代理直接调用会被明确拒绝。适合多步任务、需要迭代的截图/视频分析，以及 **3D 模型**：Gemini 4 没有原生 text-to-mesh API，子代理应写 Blender（本机 `blender` 在 PATH 上）或 Three.js 脚本并导出 STL/GLB。工具会等子代理结束，把最终文本交回来。

3D 任务模板：让子代理用 Blender Python API 建模型、后台运行 Blender、把 GLB 与 STL 都导出到指定目录，并回报路径与字节数；不要要求 Gemini 直接输出 mesh。

简单资产生成优先用 `gemini_generate`；只有需要多步判断、工具调用或 3D 时才用 `gemini_delegate`。不要把简单任务也交给子代理。

## 同意、费用与隐私

- 主代理调用上述工具时，工具内部会弹提问：列出将发送给 Google AI Studio 的文件、模型选项（来自 `gemini_models` 的实时列表或 `candidates`；每项带擅长说明）以及「不调用 Gemini」。你不需要在调用前自己再问一遍。
- 如果用户在框里**自己写回答**而不是选选项（返回值说「还不是同意」并给出原话）：这不是同意——先由你分析这条回答（要不要换模型/缩范围），若决定继续，重新调用同一工具并带 `confirmed: true`（可改 `model`/`candidates`），工具会再弹一次「确认执行」框，用户确认后才真正发送；不想继续就别调用。
- 用户跳过、选择「不调用 Gemini」或回答无法识别时，工具返回**拒绝**。此时停止该路径，**不要重试同一请求，不要换个说法再问**，直接告诉用户已取消并用当前模型继续。120 秒无人回答记为 pending（没有调用、没有外发），也不等于同意。
- 用户选「由智能体自行选择」时表示把模型选择交回给你：沿用你本次传入的模型（没有传入就用默认模型）继续调用，这不算拒绝，也不需要再问一次。
- 如果返回的是预算上限提示（每日次数/估算美元/单次单价），说明**没有调用也没有外发**；不要循环重试，把限额告诉用户，等其调整 `budget` 配置或下次再来。
- 这些文件会离开本机发送到 Google，并可能产生费用；只发送完成任务所必需的文件。`usageLog` 只记用量与产物路径，不记提示词/文件内容/密钥；`estimatedCostUsd` 是估算不是账单。

## 模型

- 默认 `gemini-4-neon`（编码与 agentic 主力，快）。日常省钱用 `gemini-4-hydrogen` 或 `gemini-helium`；最难的任务用 `gemini-4-carbon`。实时列表以 `gemini_models` 为准。
- 不要使用 `gemini-4-argon`（已弃用）或 `Pro/Flash/Flash-Lite Latest` 这类滚动别名。不要在用户未选择时擅自换更贵的模型。

## 结果评估（必须做）

工具返回后，不要直接把内容当作事实。逐条对照原任务检查：

1. 是否回答了每项要求（不是只回答了一部分）；
2. 有没有编造观察——特别是图片、音频、视频里「看到了/听到了」的具体内容；
3. `gemini_generate` 报告的生成文件是否真的存在、可打开；
4. 是否出现 `finishReason` 异常、停止原因非 `completed`、截断或诊断信息；
5. 工具是否返回错误码：`429`/`RATE_LIMITED` 已有有界重试，`402`/`CREDITS_EXHAUSTED` 不要重试，`401/403`/`AUTH` 或 `MISSING_CREDENTIAL` 先检查凭据，`ABORTED` 不要假装成功。

检查通过后再用它继续完成工作。不通过或无法核实时，明确写出缺口并询问用户是否重试或换方法；不要把猜测包装成结论。
