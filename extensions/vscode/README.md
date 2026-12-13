# Mermaid MCP Canvas for VS Code

> 简体中文用户：本文后半是[完整中文说明](#简体中文使用说明)，含 agent/MCP 接入与排障。

Draw Mermaid diagrams on a canvas, in the editor that already has the file
open — a `.mmd` file, or a ` ```mermaid ` block inside the Markdown you were
already writing. The file stays ordinary: VS Code owns it, so the dirty dot,
undo, save and the diff against `HEAD` all behave exactly as they do for the
text.

Nothing leaves your machine. The editor is bundled — no service, no account,
no network call of its own.

## Getting started

Open a `.mmd` or `.mermaid` file, then run **Mermaid MCP Canvas: Open on the canvas**
from the command palette, or use **Reopen Editor With…** and pick Mermaid MCP Canvas.

The text editor stays the default. The canvas is a second way to look at the
file, not a replacement for reading it — and edits go both ways: move a node
and the file is rewritten, type in a text editor open on the same file and the
canvas redraws.

Seven diagram families can be edited on the canvas: flowchart, sequence, class,
state, entity-relationship, C4 and `architecture-beta`. Anything else Mermaid
can draw opens read-only, rendered rather than refused.

## Mermaid inside Markdown

Most Mermaid is not in a `.mmd` file — it is a fenced block in a README, an ADR
or a page under `docs/`. Those get an **Open on canvas** action above the fence:

````markdown
```mermaid
flowchart TD
  api --> db
```
````

Click it and the canvas takes over the editor, on that block alone. What you
draw is written back into the same fence, with the rest of the document — and
the block's own indentation, if it sits inside a list item — left alone. The
command palette has the same thing as **Mermaid MCP Canvas: Open the Mermaid block at the
cursor on the canvas**, which is also how to reach it without a mouse.

Tilde fences and longer backtick fences work. A ` ```mermaid ` block nested
inside a wider fence is example text about Mermaid rather than Mermaid, and is
skipped, as is a block with no closing fence. Set
`mermaid-mcp-canvas.codeLens.enabled` to `false` to turn the action off.

If the block is deleted while its canvas is open, Mermaid MCP Canvas stops writing to the
file and says so once, rather than guessing at a neighbouring block. The panel
stays open so you can copy your work out of it.

## Saving is VS Code's

While VS Code owns the file, Mermaid MCP Canvas stands aside from it: no Save, no Save
as…, no Open, no Reload from disk, no New diagram, and no document tabs of its
own. <kbd>Ctrl</kbd>+<kbd>S</kbd> and <kbd>Ctrl</kbd>+<kbd>O</kbd> reach VS
Code rather than being intercepted, and nothing is kept in the extension's own
storage.

Everything that edits the diagram is still here — templates, import, export,
the canvas, the Mermaid source panel — because VS Code saves whatever comes
out of them.

## Let your agent edit your diagrams (MCP)

The extension ships its own MCP endpoint on `127.0.0.1` — one URL, no second
package, no clone. Once the extension is active (open any `.mmd` or Markdown
file), point your agent at it:

```sh
# Claude Code
claude mcp add --transport http mermaid-mcp-canvas http://127.0.0.1:47821/mcp
```

```jsonc
// Any MCP client — .mcp.json (CodeBuddy / Claude Code workspace),
// Claude Desktop, Cursor …
{
  "mcpServers": {
    "mermaid-mcp-canvas": { "url": "http://127.0.0.1:47821/mcp" },
  },
}
```

Your agent then gets eight tools:

| Tool                    | What it does                                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_diagrams`         | Find every `.mmd` / `.mermaid` file in the workspace                                                                                                              |
| `read_diagram`          | Raw mermaid source + parsed structure (nodes/edges/groups)                                                                                                        |
| `validate_mermaid`      | Parse-check code without writing anything                                                                                                                         |
| `write_diagram`         | Validated write; broken mermaid is rejected, and your manual layout (`%% graph:positions`, `%% graph:waypoints`) is carried over for nodes/edges that still exist |
| `vscode_status`         | Is the bridge reachable, which files have a canvas open                                                                                                           |
| `vscode_open_on_canvas` | Open a file on the canvas (optionally split beside the text)                                                                                                      |
| `vscode_edit`           | Edit the document exactly as typing would                                                                                                                         |
| `vscode_canvas_state`   | What the canvas actually holds — code, drawn nodes, `inSync` check                                                                                                |

Typical flow: the agent writes a diagram → opens it on your canvas → reads the
canvas state back to confirm it really drew — then you drag nodes around and
the file updates itself. Nothing leaves your machine.

The port comes from the setting `mermaid-mcp-canvas.bridgePort` (default
`47821`; set `0` to switch it off; `MERMAID_MCP_CANVAS_PORT` overrides it).
The bridge answers loopback sockets only and refuses any request carrying an
`Origin` header, so a web page you are browsing cannot drive it.

## Troubleshooting

| Symptom                                                             | Fix                                                                                                                                                        |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent tools report the bridge unreachable                           | Open any `.mmd` or Markdown file once — the extension activates on those languages and starts the bridge. Check with `curl http://127.0.0.1:47821/status`. |
| Canvas panel is blank (e.g. right after reinstalling the extension) | Close the canvas tab and **Open on the canvas** again — a webview whose files were swapped out underneath it does not recover on its own.                  |
| `.mmd` opens as Plain Text / extension seems inactive               | Check the extension is not disabled, the window is not in Restricted Mode (untrusted folder), and you are not in a separate VS Code profile.               |

## Known limitations

- **Mermaid MCP Canvas is alpha, and this carries it.** The accessibility report is
  self-assessed, the translations have not been reviewed by native speakers,
  and there has been no independent security review.
- **The canvas's undo history is its own.** Closing the editor tab and
  reopening it re-reads the file, as it should, but the canvas does not
  restore its undo stack — that one is not VS Code's. <kbd>Ctrl</kbd>+<kbd>Z</kbd>
  in the text editor is unaffected.

## Elsewhere

Mermaid MCP Canvas also runs as a [web app](https://xmheilong.github.io/mermaid-mcp-canvas/), a desktop
application, `npx mermaid-mcp-canvas`, and an MCP server for agents. Source, issues and
the full changelog are at
[github.com/xmheilong/mermaid-mcp-canvas](https://github.com/xmheilong/mermaid-mcp-canvas).

MIT licensed.

---

## 简体中文使用说明

在画布上编辑 Mermaid 图，与文本**双向同步**——不管是 `.mmd` 文件，还是你正在写的
Markdown 里的 ` ```mermaid ` 代码块。文件还是那个普通文件：脏标记、撤销、保存、
与 `HEAD` 的 diff 全部照旧由 VS Code 管。所有处理都在你本机完成，没有服务器、
没有账号、没有任何网络请求。

### 快速上手

1. 安装扩展后，打开一个 `.mmd` / `.mermaid` 文件——右上角点 **Open on the canvas**
   即在旁边分屏打开画布；或用 **Reopen Editor With…** 选 Mermaid MCP Canvas。
2. **双向同步**：在画布上拖节点、连线、重命名，文件自动改写；在文本编辑器里打字，
   画布半秒内跟着重绘。
3. **Markdown 里的图**：` ```mermaid ` 代码块上方会出现 **Open on canvas** 按钮，
   点击即就地编辑，写回时只动那个代码块，文档其余部分和缩进原样保留。
4. 可在画布上编辑的图族：flowchart、sequence、class、state、entity-relationship、
   C4、`architecture-beta`；其余 Mermaid 能画的类型以只读渲染打开。

### 让 agent 编辑你的图（MCP，装完扩展即用）

扩展自带 `127.0.0.1` 上的 MCP 端点——**一行接入，不用 clone、不用第二个包**。
前提只是扩展激活过（打开过任意 `.mmd` 或 Markdown 文件），桥默认开启：

```sh
# Claude Code
claude mcp add --transport http mermaid-mcp-canvas http://127.0.0.1:47821/mcp
```

```jsonc
// 通用 .mcp.json（CodeBuddy / Claude Code 工作区；Claude Desktop、Cursor 同理）
{
  "mcpServers": {
    "mermaid-mcp-canvas": { "url": "http://127.0.0.1:47821/mcp" },
  },
}
```

接入后 agent 拿到 8 个工具：

| 工具                    | 作用                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `list_diagrams`         | 列出工作区所有 `.mmd` / `.mermaid` 文件                                                                             |
| `read_diagram`          | 原始 Mermaid 源码 + 解析后的结构（节点/边/分组）                                                                    |
| `validate_mermaid`      | 只解析校验，不写盘                                                                                                  |
| `write_diagram`         | 校验后写入；坏代码直接拒绝，且你手摆的布局（`%% graph:positions`、`%% graph:waypoints`）为仍然存在的节点/边自动续接 |
| `vscode_status`         | 桥是否可达、哪些文件开着画布                                                                                        |
| `vscode_open_on_canvas` | 把文件在画布上打开（可分屏在文本旁）                                                                                |
| `vscode_edit`           | 在 VS Code 里改文档——与打字触发完全相同的事件                                                                       |
| `vscode_canvas_state`   | 画布实际持有的代码、已绘节点、`inSync` 对账                                                                         |

典型工作流：agent 写图 → 在你的画布上打开 → 读回画布状态确认真的画出来了 →
你在画布上拖拽微调 → 文件自动更新。全程零屏幕操作，什么都不离开你的电脑。

端口由设置 `mermaid-mcp-canvas.bridgePort` 决定（默认 `47821`，设 `0` 关闭，
环境变量 `MERMAID_MCP_CANVAS_PORT` 优先）。桥只应答本机回环地址，并拒绝任何带
`Origin` 头的请求——你正在浏览的网页驱动不了它。

### 界面语言 / 中英文切换

- **插件内的命令、设置文案**：随 VS Code 显示语言切换——`Ctrl+Shift+P` →
  **Configure Display Language** → 选中文（或 English），重启即可。
- **本说明页（市场介绍）**：Marketplace 只展示一份 README、不按语言切换，
  因此本文采用中英对照——上半英文、下半中文。

### 排障

| 现象                                    | 解决                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| agent 报桥不可达                        | 打开任意 `.mmd` 或 Markdown 文件一次（扩展按语言事件激活并启动桥）；本机执行 `curl http://127.0.0.1:47821/status` 应有响应 |
| 画布面板空白（如卸载重装后）            | 关掉画布标签，重新 **Open on the canvas**——资源被换掉的旧面板不会自愈                                                      |
| `.mmd` 显示为 Plain Text / 扩展像没生效 | 检查扩展是否被禁用、窗口是否处于受限模式（不受信任的文件夹）、是否在另一个 VS Code 配置文件（Profile）里                   |

### 已知限制

- 画布的撤销历史是自己的：关标签重开会重读文件，但不恢复画布的撤销栈；
  文本编辑器里的 `Ctrl+Z` 不受影响。
- 无障碍报告为自评，翻译未经母语者审阅，尚无独立安全审计。
