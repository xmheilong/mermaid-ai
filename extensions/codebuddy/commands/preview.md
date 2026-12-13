---
description: "在本地画布上预览一个 Mermaid 图文件或 Markdown 里的 mermaid 代码块"
argument-hint: "[文件路径] [--port 端口号]"
---

把 "$ARGUMENTS" 里给出的文件在 Mermaid MCP Canvas 画布上打开。

步骤：

1. 解析出文件路径（默认取第一个非 `--` 开头的参数）。若未给出，就在工作目录里找 `.mmd`、`.mermaid` 文件或 Markdown 文件，列出候选让用户选。
2. 确认文件存在；如果是 Markdown，提示用户在 Mermaid MCP Canvas 里直接点击 mermaid 代码块上方的 "Open on canvas" 入口，或整篇打开。
3. 端口取 `--port` 参数，未给则用默认 4173。
4. 后台运行：`npx -y mermaid-mcp-canvas@latest <文件> --port <端口> --no-open`
5. 服务就绪后告诉用户打开 <http://127.0.0.1:4173>——浏览器里是画布编辑器，和该文件双向同步：画布上改图会写回文件，文件改动也会刷新画布。
6. 提醒用户：服务是本地进程，画布关掉、Ctrl-C 停掉进程即可，文件不会留下任何额外状态。
