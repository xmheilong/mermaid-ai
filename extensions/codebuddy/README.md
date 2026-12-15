# Mermaid-AI for CodeBuddy

A CodeBuddy plugin that puts [Mermaid-AI](https://github.com/xmheilong/mermaid-ai) —
a visual editor for Mermaid diagrams — one command away. Mermaid-AI runs entirely
locally: the editor is static files, makes no network requests, and the
diagram stays two-way synced with the ordinary `.mmd` / `.mermaid` file (or a

```mermaid block inside Markdown) that is already on your disk.

## What it gives you

| Component | Invocation | What it does |
|---|---|---|
| Skill `mermaid-canvas` | `/mermaid-ai:mermaid-canvas`, or auto-invoked when a diagram needs seeing | Starts the local canvas editor for the diagram in context and explains the two-way sync |
| Command `preview` | `/mermaid-ai:preview <file.mmd> [--port <n>]` | Starts the canvas editor for an explicit file and reports the URL |

Under the hood both run `npx -y mermaid-ai@latest <file> --no-open` — no global
install, nothing outside the project, the diagram never leaves the machine.

## Install

From the official marketplace:

```

/plugin install mermaid-ai@codebuddy-plugins-official

```

Or from a checkout of this repository:

```

/plugin marketplace add xmheilong/mermaid-ai
/plugin install mermaid-ai@xmheilong

```

## Try it

```

/mermaid-ai:preview docs/architecture.mmd

```

CodeBuddy starts the editor and hands you <http://127.0.0.1:4173>. Draw on
the canvas; the file on disk follows, and vice versa. Close the tab and stop
the process when done — nothing is left behind.

## Development

Test the plugin from this directory without installing it:

```

codebuddy --plugin-dir ./extensions/codebuddy
/mermaid-ai:preview some-file.mmd

```

Run `/reload-plugins` after edits to pick up changes without restarting.

## License

MIT, same as Mermaid-AI itself. See `extensions/vscode/LICENSE`.
```
