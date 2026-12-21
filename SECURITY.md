# 安全说明

- **凭据**：插件通过 DSH 凭证服务按名解析 `GOOGLE_API_KEY`，不读取配置文件中的明文，也不会把密钥写进会话日志或错误消息。模型请求使用 `x-goog-api-key` 请求头，不把密钥放进 URL。
- **文件外发**：`gemini_analyze` / `gemini_generate` / `gemini_delegate` 会把用户指定的文件发送到 Google AI Studio。主代理调用前会弹出确认问题；跳过或拒绝表示不发送。子代理内调用沿用父级 `gemini_delegate` 已经取得的同意。
- **3D / 代码执行**：`gemini_delegate` 启动的 DSH 子代理继承掌灯预设的工具（含 `bash`）。3D 工作流会运行 Blender 脚本；与普通 bash 工具一样，它以运行 DSH 的用户权限执行，请只对受信任的任务使用。
- **错误**：HTTP 402（预付余额耗尽）、429（限流）、401/403（认证）会映射为明确的错误代码并如实返回，不静默换模型或自动重试。
- **报告问题**：请通过仓库 Issues 报告安全问题，不要在公开 issue 里粘贴 API key 或私人文件内容。
