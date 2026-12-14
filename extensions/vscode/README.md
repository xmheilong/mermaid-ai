# Mermaid MCP Canvas for VS Code

> 简体中文用户：本文后半是[完整中文说明](#简体中文使用说明)，含 agent 协作与排障。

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

## Your agent can read the diagram — it cannot change it

The canvas is yours. There is **no MCP server and no listening port**: the
extension never hands an agent a way to write your document, so there is
nothing to configure and no port two windows could fight over.

An agent can read, and talk. In the Generate panel, choose the **CodeBuddy
session** or **OpenCode session** engine: a turn hands the current Mermaid
source to the agent and its answer comes back into the conversation — its
words, plus the diagram it suggests, drawn read-only beside them. Nothing is
applied, so the drawing stays exactly as you left it. The picker above the
composer lists each agent's conversations by project, and the one you choose is
remembered for that document. Once the file is saved, any agent can read it with
its own file tools; taking the suggestion is your edit to make.

**OpenCode records the turn but may not show it.** A turn sent through
`opencode acp` is written into the chosen conversation — the agent sees it and
can answer from it — but the OpenCode window does not display turns written by
that separate process, even after closing and reopening the conversation.
CodeBuddy has no such gap: its turn runs inside the window's own agent. The
answer in the canvas panel is always there, so nothing is lost.

## Troubleshooting

| Symptom                                                             | Fix                                                                                                                                          |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Canvas panel is blank (e.g. right after reinstalling the extension) | Close the canvas tab and **Open on the canvas** again — a webview whose files were swapped out underneath it does not recover on its own.    |
| `.mmd` opens as Plain Text / extension seems inactive               | Check the extension is not disabled, the window is not in Restricted Mode (untrusted folder), and you are not in a separate VS Code profile. |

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
application and `npx mermaid-mcp-canvas`. Source, issues and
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

### agent 只能读你的图，改不了

画布是你的。这里**没有 MCP 服务器，也没有监听端口**：扩展不向 agent 提供写文档的
途径，所以没有要配置的东西，也没有两个窗口能抢的端口。

agent 能做的是"读"和"说"。在 Generate 面板把引擎选成 **CodeBuddy 会话**或
**OpenCode 会话**：一轮把当前的 Mermaid 源码交给它，回答回到对话里——说明，加上它
建议的那张图（只读预览）。没有任何东西被应用，画布保持你离开时的样子。面板里的
对话列表按项目分组，选中的那条会记在这张图上。文件保存后，任何 agent 都能用自己的
文件工具读它；要不要采纳建议，由你决定。

**OpenCode 会记下这一轮，但界面可能不显示。** 通过 `opencode acp` 发的一轮会写进
你选中的对话——agent 看得到、也能据此回答——但 OpenCode 窗口不显示另一个进程写入的
轮次，关掉再打开这条对话也一样。CodeBuddy 没有这个缺口：它的一轮就跑在窗口自己的
agent 里。画布面板里的回答始终在，所以内容不会丢。

### 界面语言 / 中英文切换

- **插件内的命令、设置文案**：随 VS Code 显示语言切换——`Ctrl+Shift+P` →
  **Configure Display Language** → 选中文（或 English），重启即可。
- **本说明页（市场介绍）**：Marketplace 只展示一份 README、不按语言切换，
  因此本文采用中英对照——上半英文、下半中文。

### 排障

| 现象                                    | 解决                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 画布面板空白（如卸载重装后）            | 关掉画布标签，重新 **Open on the canvas**——资源被换掉的旧面板不会自愈                                    |
| `.mmd` 显示为 Plain Text / 扩展像没生效 | 检查扩展是否被禁用、窗口是否处于受限模式（不受信任的文件夹）、是否在另一个 VS Code 配置文件（Profile）里 |

### 已知限制

- 画布的撤销历史是自己的：关标签重开会重读文件，但不恢复画布的撤销栈；
  文本编辑器里的 `Ctrl+Z` 不受影响。
- 无障碍报告为自评，翻译未经母语者审阅，尚无独立安全审计。
