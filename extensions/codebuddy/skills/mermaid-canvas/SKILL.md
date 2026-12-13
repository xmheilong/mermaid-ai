---
name: mermaid-canvas
description: Preview or edit a Mermaid diagram on a visual canvas with two-way sync to the source file. Use when the user wants to visualize, tweak, or review a .mmd/.mermaid file or a ```mermaid code block in Markdown — drawing, layout fixes, node styling, or checking how a diagram renders.
---

# Mermaid MCP Canvas — visual Mermaid editing on a canvas

Mermaid MCP Canvas serves a local, browser-based canvas editor for Mermaid diagrams.
The source of truth is always the file on disk: the canvas and the file
stay in two-way sync, and the file remains an ordinary Mermaid file.

## When to use this skill

- The user asks to see, check, or tweak how a Mermaid diagram looks.
- The user is hand-editing a `.mmd`/`.mermaid` file or a ```mermaid block
  and struggles with layout, node placement, or readability.
- The user wants to move things around visually instead of editing text.

## How to open a diagram

1. Resolve the target file: the one the user named, or the first
   `.mmd` / `.mermaid` / Markdown file in context. Ask if ambiguous.
2. Start the editor in the background (never block the conversation):

   ```bash
   npx -y mermaid-mcp-canvas@latest <file> --no-open
   ```

   Defaults to port 4173; pass `--port <n>` if that port is taken.

3. Give the user the URL `http://127.0.0.1:4173` and tell them the
   canvas and the file are two-way synced: edits on the canvas write
   back to the file, and file changes refresh the canvas.
4. For Markdown files, point out the "Open on canvas" action above
   each mermaid code block, so a single block can be opened on its own.

## Good practice

- Run it in the background so the conversation keeps flowing; report the
  URL as soon as the server is up.
- The server is a plain local process. Killing it leaves nothing behind —
  no config, no storage, no network calls; the editor is static files.
- When the user edits on the canvas, the file changes on disk. Re-read the
  file before making your own text edits to the same file, or your edit
  may clobber what they drew.
