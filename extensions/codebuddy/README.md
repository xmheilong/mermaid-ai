# Mermaid MCP Canvas for CodeBuddy

A CodeBuddy plugin that puts [Mermaid MCP Canvas](https://github.com/xmheilong/mermaid-mcp-canvas) —
a visual editor for Mermaid diagrams — one command away. Mermaid MCP Canvas runs entirely
locally: the editor is static files, makes no network requests, and the
diagram stays two-way synced with the ordinary `.mmd` / `.mermaid` file (or a

```mermaid block inside Markdown) that is already on your disk.

## What it gives you

| Component | Invocation | What it does |
|---|---|---|
| Skill `mermaid-canvas` | `/mermaid-mcp-canvas:mermaid-canvas`, or auto-invoked when a diagram needs seeing | Starts the local canvas editor for the diagram in context and explains the two-way sync |
| Command `preview` | `/mermaid-mcp-canvas:preview <file.mmd> [--port <n>]` | Starts the canvas editor for an explicit file and reports the URL |

Under the hood both run `npx -y mermaid-mcp-canvas@latest <file> --no-open` — no global
install, nothing outside the project, the diagram never leaves the machine.

## Install

From the official marketplace:

```

/plugin install mermaid-mcp-canvas@codebuddy-plugins-official

```

Or from a checkout of this repository:

```

/plugin marketplace add xmheilong/mermaid-mcp-canvas
/plugin install mermaid-mcp-canvas@xmheilong

```

## Try it

```

/mermaid-mcp-canvas:preview docs/architecture.mmd

```

CodeBuddy starts the editor and hands you <http://127.0.0.1:4173>. Draw on
the canvas; the file on disk follows, and vice versa. Close the tab and stop
the process when done — nothing is left behind.

## Development

Test the plugin from this directory without installing it:

```

codebuddy --plugin-dir ./extensions/codebuddy
/mermaid-mcp-canvas:preview some-file.mmd

```

Run `/reload-plugins` after edits to pick up changes without restarting.

## License

MIT, same as Mermaid MCP Canvas itself. See `extensions/vscode/LICENSE`.
```
