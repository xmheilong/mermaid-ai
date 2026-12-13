/**
 * The extension's validator, bundled to `media/validator/entry.mjs` by
 * `scripts/bundle-validator.mjs` and run in a child process.
 *
 * One JSON line in — `{ code, existing }` — one out: the result of
 * `prepareDiagram`, the same function the stdio MCP server answers with, so
 * a write does the same thing whichever transport asked. The DOM jsdom
 * provides has to exist before mermaid is evaluated, hence the setup above
 * the dynamic import; esbuild keeps that import lazy, so it does.
 *
 * jsdom itself stays out of the bundle (its file-relative worker does not
 * survive bundling) and ships as the extension's own dependency instead.
 */
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
try {
  g.navigator = dom.window.navigator;
} catch {
  // Node ≥21 exposes a read-only global navigator; that one works too.
}

const { prepareDiagram } = await import("../../src/model/validate");
const readline = await import("node:readline");

for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { code, existing } = JSON.parse(line) as { code: string; existing: string | null };
  const prepared = await prepareDiagram(code, existing);
  process.stdout.write(`${JSON.stringify(prepared)}\n`);
  process.exit(0);
}
