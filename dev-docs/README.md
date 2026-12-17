# Development docs

Local-only development documentation for this project.

This directory is committed to the local Git repository only and is not meant
to be pushed to GitHub. Public user-facing documentation lives in `docs/`.

## Index

- [state-transitions.md](state-transitions.md) — runtime state model: workspace documents (instances), per-document history/chat/draft, global sidebar tabs and system prompt, and the switching pipeline.
- [local-build-testing.md](local-build-testing.md) — local build, deb packaging and deb testing commands (Node 24 via nvm, electron-builder, dpkg-deb).
