/**
 * MCP server exposing Mermaid MCP Canvas's mermaid diagrams to LLM agents.
 *
 * Diagrams are plain .mmd files under GRAPH_DIR (default: cwd). Agents can
 * list, read, validate and write them; writes are parser-validated, and a
 * rewrite that drops the %% graph:positions line inherits the old manual
 * layout for nodes that still exist.
 *
 * The `vscode_*` tools reach a running VS Code through its local bridge
 * (see extensions/vscode/src/bridge.ts): open a file on the canvas, edit the
 * document the way typing does, and ask the canvas what it is holding.
 *
 * Run:  npx tsx mcp/server.ts
 */
import { JSDOM } from "jsdom";

// mermaid needs DOM globals at module-evaluation time, so install them
// before any (dynamic) import of the model code.
const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
try {
  g.navigator = dom.window.navigator;
} catch {
  // Node ≥21 exposes a read-only global navigator; that one works too.
}

const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = await import("zod");
const path = await import("node:path");
const fs = await import("node:fs/promises");
const { prepareDiagram } = await import("../src/model/validate.ts");

const ROOT = path.resolve(process.env.GRAPH_DIR ?? process.cwd());
const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

function resolveSafe(rel: string): string {
  const abs = path.resolve(ROOT, rel);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) {
    throw new Error(`Path escapes the diagram root (${ROOT}): ${rel}`);
  }
  return abs;
}

async function listMmd(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...(await listMmd(path.join(dir, entry.name))));
    } else if (entry.name.endsWith(".mmd")) {
      out.push(path.relative(ROOT, path.join(dir, entry.name)));
    }
  }
  return out;
}

async function structureOf(code: string) {
  const prepared = await prepareDiagram(code, null);
  if (!prepared.ok) throw new Error(prepared.error);
  return prepared.structure;
}

function text(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorText(err: unknown) {
  return {
    isError: true,
    content: [
      { type: "text" as const, text: err instanceof Error ? err.message : String(err) },
    ],
  };
}

/**
 * Read from the manifest rather than written here. This string is what an MCP
 * client records and reports as the server it talked to, and a second copy of
 * a version number is a copy that stops being true — this one said 0.1.0
 * across three releases.
 */
const { version } = JSON.parse(
  await fs.readFile(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const server = new McpServer({ name: "mermaid-mcp-canvas", version });

server.registerTool(
  "list_diagrams",
  {
    title: "List diagrams",
    description: `List all mermaid diagram files (.mmd) under the diagram root (${ROOT}).`,
    inputSchema: {},
  },
  async () => text({ root: ROOT, diagrams: await listMmd(ROOT) }),
);

server.registerTool(
  "read_diagram",
  {
    title: "Read diagram",
    description:
      "Read a .mmd diagram file. Returns the raw mermaid source plus a parsed structural summary (nodes, edges, groups). The %% graph:positions comment (with the %% graph:arranged marker beside it) holds the user's manual layout — preserve both verbatim unless you intend to move nodes.",
    inputSchema: { path: z.string().describe("Path relative to the diagram root") },
  },
  async ({ path: rel }) => {
    try {
      const code = await fs.readFile(resolveSafe(rel), "utf8");
      return text({ path: rel, code, structure: await structureOf(code) });
    } catch (err) {
      return errorText(err);
    }
  },
);

server.registerTool(
  "validate_mermaid",
  {
    title: "Validate mermaid code",
    description:
      "Validate mermaid diagram code without writing anything. Returns the parsed structure, or the parse error. Covers the seven families Mermaid MCP Canvas understands structurally: flowchart, stateDiagram-v2, erDiagram, classDiagram, sequenceDiagram, C4 and architecture-beta. Other types mermaid can render (gantt, pie, mindmap, timeline, …) are reported as an error here, because this tool answers with structure rather than with a yes.",
    inputSchema: { code: z.string().describe("Mermaid diagram source") },
  },
  async ({ code }) => {
    try {
      return text({ valid: true, structure: await structureOf(code) });
    } catch (err) {
      return errorText(err);
    }
  },
);

server.registerTool(
  "write_diagram",
  {
    title: "Write diagram",
    description:
      "Create or overwrite a .mmd diagram file. The code is validated with mermaid's parser first — invalid code is rejected and nothing is written. If the file already had %% graph:positions or %% graph:waypoints lines and the new code has none, the layout (and its %% graph:arranged marker) is carried over for the nodes and edges that still exist, so the user's manual work survives your edit.",
    inputSchema: {
      path: z.string().describe("Path relative to the diagram root, e.g. docs/flow.mmd"),
      code: z.string().describe("Complete mermaid diagram source"),
    },
  },
  async ({ path: rel, code }) => {
    try {
      const abs = resolveSafe(rel);
      let existing: string | null = null;
      try {
        existing = await fs.readFile(abs, "utf8");
      } catch {
        // new file — nothing to carry over
      }
      // Parse and carry the layout over before touching disk: invalid code
      // never gets as far as a write.
      const prepared = await prepareDiagram(code, existing);
      if (!prepared.ok) throw new Error(prepared.error);
      const finalCode = prepared.code;
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, finalCode, "utf8");
      return text({
        path: rel,
        written: true,
        layoutCarriedOver: finalCode !== code,
        structure: prepared.structure,
      });
    } catch (err) {
      return errorText(err);
    }
  },
);

/* ---------- the running VS Code, through its bridge ---------- */

const BRIDGE_PORT = Number(process.env.MERMAID_MCP_CANVAS_PORT ?? "47821") || 47821;
const BRIDGE = `http://127.0.0.1:${BRIDGE_PORT}`;

/** One call to the extension's bridge. A refused connection is the common
 *  case — no VS Code asked for the bridge — and says how to switch it on. */
async function bridgeCall(
  pathname: string,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`${BRIDGE}${pathname}`, init);
  } catch {
    throw new Error(
      `VS Code bridge not reachable on ${BRIDGE}. Set "mermaid-mcp-canvas.bridgePort" to ` +
        `${BRIDGE_PORT} in VS Code settings (or export MERMAID_MCP_CANVAS_PORT) and reload the window.`,
    );
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(body.error ?? `the bridge returned HTTP ${res.status}`));
  return body;
}

function bridgePost(pathname: string, body: unknown): Promise<Record<string, unknown>> {
  return bridgeCall(pathname, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const PATH_ARG = z
  .string()
  .describe("Diagram path — absolute, or relative to the workspace folder");

server.registerTool(
  "vscode_status",
  {
    title: "VS Code status",
    description:
      `Whether the bridge of a running VS Code answers on ${BRIDGE}, and which open files ` +
      "currently have a canvas. Answers {reachable:false} — as data, not an error — when " +
      "nothing is listening.",
    inputSchema: {},
  },
  async () => {
    try {
      return text({ reachable: true, ...(await bridgeCall("/status")) });
    } catch (err) {
      return text({
        reachable: false,
        bridge: BRIDGE,
        hint: err instanceof Error ? err.message : String(err),
      });
    }
  },
);

server.registerTool(
  "vscode_open_on_canvas",
  {
    title: "Open on the canvas",
    description:
      "Open a diagram file on the canvas in the running VS Code — the same gesture as the " +
      'editor title\'s "Open on the canvas" button, without clicking it.',
    inputSchema: {
      path: PATH_ARG,
      beside: z
        .boolean()
        .optional()
        .describe("Open beside the current editor instead of in its place"),
    },
  },
  async ({ path, beside }) => {
    try {
      await bridgePost("/open", { path, beside });
      return text({ opened: path, beside: beside === true });
    } catch (err) {
      return errorText(err);
    }
  },
);

server.registerTool(
  "vscode_edit",
  {
    title: "Edit in VS Code",
    description:
      "Replace the whole document in the running VS Code. This fires the very event a " +
      "person's typing fires, so it exercises the real editor→canvas sync path — unlike " +
      "write_diagram, which writes the file on disk and is parser-validated. This one is " +
      "raw: half-typed code is allowed, because that is what typing produces.",
    inputSchema: {
      path: PATH_ARG,
      code: z.string().describe("The complete new document text"),
      save: z
        .boolean()
        .optional()
        .describe(
          "Save after the edit. Typing leaves the buffer dirty, and VS Code will not " +
            "reload a dirty document when the file changes on disk — save first if a " +
            "later step watches the file.",
        ),
    },
  },
  async ({ path, code, save }) => {
    try {
      await bridgePost("/edit", { path, code, save });
      return text({ edited: path, length: code.length, saved: save === true });
    } catch (err) {
      return errorText(err);
    }
  },
);

server.registerTool(
  "vscode_canvas_state",
  {
    title: "Canvas state",
    description:
      "What the open canvas for a file is holding: the document's text, the code the canvas " +
      "has parsed, its kind, any parse error and the nodes it has drawn — plus `inSync`, " +
      "whether the picture is showing the file. Errors when no canvas is open for that file " +
      "(open one first with vscode_open_on_canvas).",
    inputSchema: { path: PATH_ARG },
  },
  async ({ path }) => {
    try {
      const body = await bridgeCall(`/canvas?path=${encodeURIComponent(path)}`);
      const documentText = String(body.documentText ?? "");
      const canvas = (body.canvas ?? {}) as {
        code?: string;
        kind?: string;
        parseError?: string | null;
        nodes?: Array<{ id: string; label: string }>;
      };
      const asDocument = (s: string) => s.replace(/\n+$/, "");
      return text({
        path,
        documentText,
        canvas,
        inSync: asDocument(documentText) === asDocument(String(canvas.code ?? "")),
      });
    } catch (err) {
      return errorText(err);
    }
  },
);

await server.connect(new StdioServerTransport());
console.error(`mermaid-mcp-canvas MCP server ready — diagram root: ${ROOT}`);
