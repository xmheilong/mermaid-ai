/**
 * Bundle `validatorEntry.ts` to `media/validator/entry.mjs`.
 *
 * Mermaid and the model code go in — one ~6 MB file the validator child
 * process runs. jsdom stays external: it ships as the extension's own
 * dependency, because bundling it breaks a file-relative worker require
 * and its DOM behaviour is the same one the stdio MCP server is tested
 * against. `esbuild` resolves from the repository root, where the app's
 * build already puts it.
 */
import { build } from "esbuild";

await build({
  entryPoints: ["validatorEntry.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  minify: true,
  outfile: "media/validator/entry.mjs",
  external: ["jsdom", "canvas", "bufferutil", "utf-8-validate"],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "info",
});
