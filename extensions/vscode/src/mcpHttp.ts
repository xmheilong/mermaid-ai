import * as vscode from "vscode";
import * as http from "node:http";
import * as nodePath from "node:path";
import {
  canvasState,
  editDocument,
  openOnCanvas,
  openViews,
  readBody,
  resolveTarget,
} from "./bridge";
import type { Validator } from "./validator";

/**
 * The MCP protocol, spoken over the bridge's own port: `POST /mcp`.
 *
 * This is what makes the extension installable once and usable from any
 * agent — no clone, no second package, no spawned server. The transport is
 * MCP's Streamable HTTP in its simplest shape: JSON in, JSON out, no
 * session, no SSE — which the spec allows and every current client
 * accepts. Hand-rolled rather than pulled from `@modelcontextprotocol/sdk`
 * because that SDK is ESM-only and the extension compiles to CommonJS;
 * the surface actually needed here is four methods and one header rule.
 *
 * The four file tools answer exactly as the standalone stdio server does —
 * validation and layout carry-over happen in `Validator`, which asks the
 * shipped app — so which transport an agent connected by changes nothing
 * about what a write does to a file.
 */

/** Versions this endpoint can speak; the client's pick is echoed back. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST = PROTOCOL_VERSIONS[0];

export interface McpDeps {
  validator: Validator;
  version: string;
}

interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const PATH_ARG = {
  type: "string",
  description: "Diagram path — absolute, or relative to the workspace folder",
} as const;

const TOOLS: ToolDef[] = [
  {
    name: "list_diagrams",
    title: "List diagrams",
    description: "List the diagram files (.mmd and .mermaid) under the open workspace folders.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_diagram",
    title: "Read diagram",
    description:
      "Read a diagram file. Returns the raw mermaid source plus a parsed structural summary " +
      "(nodes, edges, groups). The %% graph:positions comment holds the user's manual layout — " +
      "preserve it verbatim unless you intend to move nodes.",
    inputSchema: {
      type: "object",
      properties: { path: PATH_ARG },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "validate_mermaid",
    title: "Validate mermaid code",
    description:
      "Validate mermaid diagram code without writing anything. Returns the parsed structure, " +
      "or the parse error. Covers the families Mermaid MCP Canvas understands structurally: " +
      "flowchart, stateDiagram-v2, erDiagram, classDiagram, sequenceDiagram, C4 and " +
      "architecture-beta. Other types mermaid can render (gantt, pie, mindmap, timeline, …) " +
      "are reported as an error here, because this tool answers with structure rather than " +
      "with a yes.",
    inputSchema: {
      type: "object",
      properties: { code: { type: "string", description: "Mermaid diagram source" } },
      required: ["code"],
      additionalProperties: false,
    },
  },
  {
    name: "write_diagram",
    title: "Write diagram",
    description:
      "Create or overwrite a diagram file. The code is validated with mermaid's parser " +
      "first — invalid code is rejected and nothing is written. If the file already had " +
      "%% graph:positions or %% graph:waypoints lines and the new code has none, the layout " +
      "is carried over for the nodes and edges that still exist, so the user's manual work " +
      "survives your edit.",
    inputSchema: {
      type: "object",
      properties: {
        path: PATH_ARG,
        code: { type: "string", description: "Complete mermaid diagram source" },
      },
      required: ["path", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "vscode_status",
    title: "VS Code status",
    description:
      "Whether this bridge is answering, and which open files currently have a canvas. " +
      "Always reachable when this tool is — it is asked through the bridge itself.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "vscode_open_on_canvas",
    title: "Open on the canvas",
    description:
      "Open a diagram file on the canvas in VS Code — the same gesture as the editor " +
      'title\'s "Open on the canvas" button, without clicking it.',
    inputSchema: {
      type: "object",
      properties: {
        path: PATH_ARG,
        beside: {
          type: "boolean",
          description: "Open beside the current editor instead of in its place",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "vscode_edit",
    title: "Edit in VS Code",
    description:
      "Replace the whole document in VS Code. This fires the very event a person's typing " +
      "fires, so it exercises the real editor→canvas sync path — unlike write_diagram, " +
      "which writes the file on disk and is parser-validated. This one is raw: half-typed " +
      "code is allowed, because that is what typing produces.",
    inputSchema: {
      type: "object",
      properties: {
        path: PATH_ARG,
        code: { type: "string", description: "The complete new document text" },
        save: {
          type: "boolean",
          description:
            "Save after the edit. Typing leaves the buffer dirty, and VS Code will not " +
            "reload a dirty document when the file changes on disk — save first if a " +
            "later step watches the file.",
        },
      },
      required: ["path", "code"],
      additionalProperties: false,
    },
  },
  {
    name: "vscode_canvas_state",
    title: "Canvas state",
    description:
      "What the open canvas for a file is holding: the document's text, the code the canvas " +
      "has parsed, its kind, any parse error and the nodes it has drawn — plus `inSync`, " +
      "whether the picture is showing the file. Errors when no canvas is open for that file " +
      "(open one first with vscode_open_on_canvas).",
    inputSchema: {
      type: "object",
      properties: { path: PATH_ARG },
      required: ["path"],
      additionalProperties: false,
    },
  },
];

type Impl = (args: Record<string, unknown>, deps: McpDeps) => Promise<unknown>;

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value === "") {
    throw new Error(`Missing "${key}".`);
  }
  return value;
}

async function readText(uri: vscode.Uri): Promise<string> {
  return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
}

const IMPLS: Record<string, Impl> = {
  list_diagrams: async () => {
    const files = await vscode.workspace.findFiles(
      "**/*.{mmd,mermaid}",
      "**/{node_modules,.git,dist,out,build}/**",
    );
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
    const diagrams = files.map((uri) => {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      return folder ? nodePath.relative(folder.uri.fsPath, uri.fsPath) : uri.fsPath;
    });
    return { root, diagrams };
  },

  read_diagram: async (args, deps) => {
    const rel = str(args, "path");
    const uri = resolveTarget(rel);
    const code = await readText(uri);
    const validated = await deps.validator.validate(code, null);
    if (!validated.ok) throw new Error(validated.error ?? "The code did not parse.");
    return { path: rel, code, structure: validated.structure };
  },

  validate_mermaid: async (args, deps) => {
    const validated = await deps.validator.validate(str(args, "code"), null);
    if (!validated.ok) throw new Error(validated.error ?? "The code did not parse.");
    return { valid: true, structure: validated.structure };
  },

  write_diagram: async (args, deps) => {
    const rel = str(args, "path");
    const code = str(args, "code");
    const uri = resolveTarget(rel);
    let existing: string | null = null;
    try {
      existing = await readText(uri);
    } catch {
      // A new file — nothing to carry over.
    }
    const validated = await deps.validator.validate(code, existing);
    if (!validated.ok) throw new Error(validated.error ?? "The code did not parse.");
    const finalCode = validated.code ?? code;
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, ".."));
    await vscode.workspace.fs.writeFile(uri, Buffer.from(finalCode, "utf8"));
    return {
      path: rel,
      written: true,
      layoutCarriedOver: finalCode !== code,
      structure: validated.structure,
    };
  },

  vscode_status: async () => ({ reachable: true, views: openViews() }),

  vscode_open_on_canvas: async (args) => {
    const rel = str(args, "path");
    const beside = args.beside === true;
    await openOnCanvas(resolveTarget(rel), beside);
    return { opened: rel, beside };
  },

  vscode_edit: async (args) => {
    const rel = str(args, "path");
    const code = str(args, "code");
    const save = args.save === true;
    await editDocument(resolveTarget(rel), code, save);
    return { edited: rel, length: code.length, saved: save };
  },

  vscode_canvas_state: async (args) => {
    const rel = str(args, "path");
    const body = await canvasState(resolveTarget(rel));
    const documentText = String(body.documentText ?? "");
    const canvas = (body.canvas ?? {}) as {
      code?: string;
      kind?: string;
      parseError?: string | null;
      nodes?: Array<{ id: string; label: string }>;
    };
    const asDocument = (s: string) => s.replace(/\n+$/, "");
    return {
      path: rel,
      documentText,
      canvas,
      inSync: asDocument(documentText) === asDocument(String(canvas.code ?? "")),
    };
  },
};

interface RpcMessage {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

function result(id: string | number | null, value: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result: value };
}

function failure(
  id: string | number | null,
  code: number,
  message: string,
): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Answer one JSON-RPC message; `null` for a notification, which gets no body. */
async function answer(msg: RpcMessage, deps: McpDeps): Promise<Record<string, unknown> | null> {
  const id = msg?.id ?? null;
  const wantsReply = msg?.id !== undefined && msg?.id !== null;
  const method = typeof msg?.method === "string" ? msg.method : undefined;
  try {
    switch (method) {
      case "initialize": {
        const asked = (msg.params as { protocolVersion?: unknown } | undefined)
          ?.protocolVersion;
        return result(id, {
          protocolVersion:
            typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : LATEST,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "mermaid-mcp-canvas", version: deps.version },
        });
      }
      case "ping":
        return wantsReply ? result(id, {}) : null;
      case "tools/list":
        return result(id, { tools: TOOLS });
      case "tools/call": {
        const params = (msg.params ?? {}) as { name?: unknown; arguments?: unknown };
        const name = String(params.name ?? "");
        const impl = IMPLS[name];
        if (!impl) {
          return result(id, {
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
            isError: true,
          });
        }
        try {
          const out = await impl((params.arguments ?? {}) as Record<string, unknown>, deps);
          return result(id, {
            content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
          });
        } catch (err) {
          // Tool-level failures answer as a result the model can read, not
          // as protocol errors: a rejected write is an answer, not a fault.
          return result(id, {
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          });
        }
      }
      default:
        if (!wantsReply) return null; // an unknown notification is ignored
        return failure(id, -32601, `Unknown method: ${method ?? ""}`);
    }
  } catch (err) {
    return failure(id, -32603, err instanceof Error ? err.message : String(err));
  }
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

/** Handle one `POST /mcp`. Guards (loopback, no Origin) are the bridge's. */
export async function handleMcp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  deps: McpDeps,
): Promise<void> {
  // No SSE stream is offered, so a GET would have nothing to say and a
  // DELETE ends nothing — both answer405, which the spec permits.
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" }).end();
    return;
  }
  let payload: unknown;
  try {
    payload = await readBody(req);
  } catch (err) {
    send(res, 400, failure(null, -32700, err instanceof Error ? err.message : String(err)));
    return;
  }
  const messages = Array.isArray(payload) ? payload : [payload];
  const replies: Record<string, unknown>[] = [];
  for (const message of messages) {
    const reply = await answer((message ?? {}) as RpcMessage, deps);
    if (reply) replies.push(reply);
  }
  if (replies.length === 0) {
    // Nothing but notifications: accepted, nothing to say back.
    res.writeHead(202).end();
    return;
  }
  send(res, 200, Array.isArray(payload) ? replies : replies[0]);
}
