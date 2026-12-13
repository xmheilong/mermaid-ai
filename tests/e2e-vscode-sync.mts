/**
 * The code → canvas direction, driven through the plugin's own MCP tools.
 *
 * The extension opens a localhost bridge when a port is configured
 * (MERMAID_MCP_CANVAS_PORT here); the MCP server's `vscode_*` tools talk to
 * it. So the whole test runs the way an agent would: open the file on the
 * canvas beside its text editor, edit the document, ask the canvas what it
 * is holding — no workbench clicking, which is the part of VS Code no
 * library can reach, and which is not what is under test anyway.
 *
 * What is under test, three paths a person takes:
 *
 *   1. `vscode_edit` — the very event typing fires (onDidChangeTextDocument)
 *      must reach the open canvas;
 *   2. a change on disk (git, a formatter) must reach it too — asserted on
 *      the drawn `.react-flow__node`, not on the store;
 *   3. typed into the canvas's own source panel must redraw it, and land in
 *      the document (the canvas → file half of the loop).
 *   4. the extension's own `/mcp` endpoint must speak the protocol to an
 *      official MCP client — all eight tools, including the validator that
 *      parses and carries layouts over in a borrowed webview.
 *
 * VS Code is downloaded once by @vscode/test-electron (cached in
 * `.vscode-test/`) and driven by Playwright as the Electron app it is. Fresh
 * profile and extensions directories, so the person's own VS Code is never
 * touched.
 *
 * Run:  npm run build, then in extensions/vscode `npm run build`, then
 *       npx tsx tests/e2e-vscode-sync.mts
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { _electron as electron, type Frame } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

let failed = false;
function check(label: string, ok: boolean, detail: string): void {
  if (ok) console.log(`✓ ${label}`);
  else {
    failed = true;
    console.error(`✗ ${label} — ${detail}`);
  }
}

const extension = resolve("extensions/vscode");
for (const built of ["out/extension.js", "media/app/index.html"]) {
  if (!existsSync(join(extension, built))) {
    console.error(`extensions/vscode/${built} is missing: build the extension first.`);
    process.exit(1);
  }
}

/* ---------- a port the extension and the MCP server can share ---------- */

const probe = createServer();
await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
const bridgePort = (probe.address() as AddressInfo).port;
await new Promise<void>((done) => probe.close(() => done()));

/* ---------- a throwaway VS Code, opening the .mmd as text ---------- */

const root = mkdtempSync(join(tmpdir(), "mcp-canvas-sync-"));
const userData = join(root, "user-data");
const workspace = join(root, "workspace");
mkdirSync(join(userData, "User"), { recursive: true });
mkdirSync(workspace, { recursive: true });
writeFileSync(
  join(userData, "User", "settings.json"),
  JSON.stringify({
    // No editor association: the .mmd opens as text, which is how a person
    // meets the editor-title "Open on the canvas" button.
    "workbench.startupEditor": "none",
    "security.workspace.trust.enabled": false,
    "extensions.autoUpdate": false,
    "telemetry.telemetryLevel": "off",
  }),
);
const diagram = join(workspace, "flow.mmd");
const FIRST = 'flowchart TD\n  a["ProbeAlpha"] --> b["ProbeBeta"]\n';
const SECOND = 'flowchart TD\n  a["ProbeAlpha"] --> b["ProbeBeta"] --> c["ProbeGamma"]\n';
const THIRD =
  'flowchart TD\n  a["ProbeAlpha"] --> b["ProbeBeta"] --> c["ProbeGamma"] --> d["ProbeDelta"]\n';
const TYPED = 'flowchart TD\n  a["ProbeAlpha"] --> b["ProbeBeta"]\n  b --> z["ProbeZulu"]\n';
writeFileSync(diagram, FIRST);

const executablePath = await downloadAndUnzipVSCode("stable");
const app = await electron.launch({
  executablePath,
  env: { ...process.env, MERMAID_MCP_CANVAS_PORT: String(bridgePort) },
  args: [
    `--extensionDevelopmentPath=${extension}`,
    `--user-data-dir=${userData}`,
    `--extensions-dir=${join(root, "extensions")}`,
    "--disable-extensions",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-workspace-trust",
    workspace,
    diagram,
  ],
});
const window = await app.firstWindow();

// A throw mid-test would otherwise leave a throwaway VS Code running.
process.on("uncaughtException", (err) => {
  console.error(err);
  void app.close().finally(() => process.exit(1));
});

/* ---------- the MCP side ---------- */

const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", "mcp/server.ts"],
  env: {
    ...process.env,
    GRAPH_DIR: workspace,
    MERMAID_MCP_CANVAS_PORT: String(bridgePort),
  },
});
const client = new Client({ name: "e2e-vscode-sync", version: "0.0.0" });
await client.connect(transport);

/** Call a tool; JSON bodies come back either way, errors flagged. */
async function tool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; body: Record<string, unknown> }> {
  const res = await client.callTool({ name, arguments: args });
  const first = (res.content as Array<{ type: string; text?: string }>)[0];
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(first?.text ?? "{}") as Record<string, unknown>;
  } catch {
    body = { raw: first?.text };
  }
  return { isError: res.isError === true, body };
}

/** Poll `test` until it holds, or the timeout runs out. */
async function until(test: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await test().catch(() => false)) return true;
    await new Promise((done) => setTimeout(done, 300));
  }
  return false;
}

/** The canvas's node labels, as the webview reports them. */
async function canvasLabels(): Promise<string[]> {
  const { body } = await tool("vscode_canvas_state", { path: "flow.mmd" });
  const canvas = (body.canvas ?? {}) as { nodes?: Array<{ label: string }> };
  return (canvas.nodes ?? []).map((n) => n.label);
}

/* ---------- the workbench, for the parts only the DOM can see ---------- */

/** The frame whose `.app` is actually on screen — a disposed webview's
 *  iframe can linger in the DOM, so presence alone proves nothing. */
async function visibleCanvas(): Promise<Frame | null> {
  for (const frame of window.frames()) {
    const shown = await frame
      .locator(".app")
      .isVisible()
      .catch(() => false);
    if (shown) return frame;
  }
  return null;
}

/** Wait until a *drawn node* carries `label` — the canvas re-parsed it. */
async function waitForNode(label: string, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const frame = await visibleCanvas();
    if (frame) {
      const found = await frame
        .locator(".react-flow__node")
        .filter({ hasText: label })
        .count()
        .catch(() => 0);
      if (found > 0) return true;
    }
    await window.waitForTimeout(300);
  }
  return false;
}

/** What the workbench is showing, for diagnosing a step that went sideways. */
async function snapshot(label: string): Promise<void> {
  const tabs = await window
    .locator(".tab-label")
    .allInnerTexts()
    .catch(() => [] as string[]);
  const monacos = await window.locator(".monaco-editor").count();
  let visibleMonaco = 0;
  for (let i = 0; i < monacos; i++) {
    if (
      await window
        .locator(".monaco-editor")
        .nth(i)
        .isVisible()
        .catch(() => false)
    )
      visibleMonaco++;
  }
  console.log(
    `  [${label}] tabs=${JSON.stringify(tabs)} visibleCanvas=${(await visibleCanvas()) !== null} visibleMonaco=${visibleMonaco}`,
  );
}

/* ---------- the run ---------- */

const bridgeUp = await until(async () => {
  const { body } = await tool("vscode_status");
  return body.reachable === true;
}, 60_000);
check(
  "the extension host's bridge answers over MCP",
  bridgeUp,
  `nothing listening on 127.0.0.1:${bridgePort}`,
);
if (!bridgeUp) {
  await client.close();
  await app.close();
  rmSync(root, { recursive: true, force: true });
  process.exit(1);
}

check(
  "the .mmd opens as a text editor",
  (await window
    .locator(".monaco-editor")
    .first()
    .isVisible()
    .catch(() => false)) === true,
  "no text editor appeared",
);

/* ---------- 1. Open on the canvas, beside the text ---------- */

await tool("vscode_open_on_canvas", { path: "flow.mmd", beside: true });
const canvasShown = await until(async () => (await visibleCanvas()) !== null, 30_000);
await snapshot("after vscode_open_on_canvas");
check(
  "the canvas opens beside the text editor",
  canvasShown &&
    (await window
      .locator(".monaco-editor")
      .first()
      .isVisible()
      .catch(() => false)) === true,
  "canvas and text editor are not both on screen",
);

/* ---------- 2. an edit through the bridge reaches the open canvas ---------- */

// The same document-change event typing fires — the path the person's
// "edit the text, the canvas follows" goes through. Saved afterwards: a
// dirty buffer is one VS Code refuses to reload from disk, and the next
// step changes the file under the editor.
await tool("vscode_edit", { path: "flow.mmd", code: SECOND, save: true });
const followed = await until(async () => (await canvasLabels()).includes("ProbeGamma"), 20_000);
check(
  "an edit through the editor reaches the open canvas",
  followed,
  `canvas labels: ${JSON.stringify(await canvasLabels())}`,
);

/* ---------- 3. a change on disk reaches it too ---------- */

writeFileSync(diagram, THIRD);
const diskFollowed = await waitForNode("ProbeDelta", 30_000);
if (!diskFollowed) {
  // Which half broke: the document never reloaded, or the canvas never
  // followed a document that did?
  const { body } = await tool("vscode_canvas_state", { path: "flow.mmd" });
  const canvas = (body.canvas ?? {}) as { code?: string };
  console.log(
    `  [disk] documentText=${JSON.stringify(String(body.documentText ?? "").slice(0, 120))} canvasCode=${JSON.stringify(String(canvas.code ?? "").slice(0, 120))}`,
  );
}
check(
  "a change to the file on disk reaches the open canvas",
  diskFollowed,
  "the canvas still showed the old diagram",
);

/* ---------- 4. typed into the canvas's own source panel ---------- */

// Typing depends on focus landing in the panel, and this window shares a
// real display with whoever is at the machine — so a keystroke can go
// astray. Retried until the canvas shows it; the document check below
// insists the text actually arrived, so two sides agreeing on the *old*
// text cannot pass for sync.
let typed = false;
for (let attempt = 1; attempt <= 3 && !typed; attempt++) {
  const page = await visibleCanvas();
  if (!page) break;
  const editor = page.locator(".cm-content");
  if (!(await editor.isVisible().catch(() => false))) {
    // Narrow window: the panel is a drawer behind its toggle.
    await page
      .locator(".drawer-toggle", { hasText: "Code" })
      .click()
      .catch(() => undefined);
  }
  await editor.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined);
  await editor.click();
  await window.keyboard.press("Control+a");
  await window.keyboard.type(TYPED);
  typed = await until(async () => (await canvasLabels()).includes("ProbeZulu"), 8_000);
}
check(
  "typing in the source panel redraws the canvas",
  typed,
  `canvas labels: ${JSON.stringify(await canvasLabels())}`,
);
// …and the edit lands back in the document — the other half of the loop.
const settled = await until(async () => {
  const { body } = await tool("vscode_canvas_state", { path: "flow.mmd" });
  return body.inSync === true && String(body.documentText ?? "").includes("ProbeZulu");
}, 15_000);
check("the canvas-side edit lands in the document", settled, "document and canvas diverged");

/* ---------- 5. the extension's own /mcp endpoint ---------- */

// One URL, no spawned server: the official client speaks MCP to the bridge.
const httpTransport = new StreamableHTTPClientTransport(
  new URL(`http://127.0.0.1:${bridgePort}/mcp`),
);
const mcp = new Client({ name: "e2e-http-mcp", version: "0.0.0" });
await mcp.connect(httpTransport);

async function mcpCall(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; text: string }> {
  const res = await mcp.callTool({ name, arguments: args });
  const first = (res.content as Array<{ type: string; text?: string }>)[0];
  return { isError: res.isError === true, text: first?.text ?? "" };
}

const listed = await mcp.listTools();
const toolNames = listed.tools.map((t) => t.name).sort();
check(
  "the /mcp endpoint lists all eight tools",
  toolNames.length === 8 &&
    toolNames.includes("write_diagram") &&
    toolNames.includes("vscode_canvas_state"),
  JSON.stringify(toolNames),
);

const badCode = await mcpCall("validate_mermaid", { code: "flowchart TD\n  a --> --> b\n" });
check("validate_mermaid refuses bad code", badCode.isError, badCode.text);

const withLayout =
  'flowchart TD\n  a["W"] --> b["X"]\n\n%% graph:positions {"a":{"x":5,"y":6},"b":{"x":7,"y":8}}\n';
const written = await mcpCall("write_diagram", { path: "written.mmd", code: withLayout });
check(
  "write_diagram writes through the endpoint",
  !written.isError && existsSync(join(workspace, "written.mmd")),
  written.text,
);

const readBack = await mcpCall("read_diagram", { path: "written.mmd" });
check(
  "read_diagram reads it back with structure",
  !readBack.isError &&
    readBack.text.includes('"W"') &&
    readBack.text.includes("hasManualLayout"),
  readBack.text.slice(0, 300),
);

const rewritten = await mcpCall("write_diagram", {
  path: "written.mmd",
  code: 'flowchart TD\n  a["W"] --> b["X"] --> c["Y"]\n',
});
const onDisk = readFileSync(join(workspace, "written.mmd"), "utf8");
check(
  "a rewrite carries the manual layout over",
  !rewritten.isError &&
    rewritten.text.includes('"layoutCarriedOver": true') &&
    onDisk.includes('"a":{"x":5,"y":6}'),
  `rewritten=${rewritten.text.slice(0, 200)}`,
);

const httpStatus = await mcpCall("vscode_status");
check(
  "vscode_status answers over HTTP",
  !httpStatus.isError && httpStatus.text.includes('"reachable": true'),
  httpStatus.text,
);

await mcp.close();
await client.close();
await app.close();
rmSync(root, { recursive: true, force: true });
if (failed) process.exit(1);
console.log("\ncode → canvas follows the document, on every path a person takes");
