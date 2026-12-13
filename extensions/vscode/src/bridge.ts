import * as vscode from "vscode";
import * as http from "node:http";

/**
 * A way in from outside the window: a localhost HTTP bridge, on by default
 * (`mermaid-mcp-canvas.bridgePort`, 0 switches it off; the
 * `MERMAID_MCP_CANVAS_PORT` environment variable overrides both, for tests).
 *
 * Two kinds of caller talk to it. The MCP server's `vscode_*` tools — and,
 * at `/mcp`, the MCP protocol itself — open a file on the canvas, edit the
 * document (firing the very event typing fires), and ask the canvas what it
 * is actually holding, without driving the workbench UI, which is the part
 * of VS Code no library can reach. It listens on 127.0.0.1 only, and only
 * loopback sockets get an answer; a request carrying an `Origin` header —
 * which every browser cross-site write has, and no local process sends — is
 * refused outright, so a web page cannot ride the bridge into your files.
 */

/** The webview end of one open canvas: somewhere to send a `queryState`. */
interface CanvasView {
  post: (msg: Record<string, unknown>) => void;
}

/** Open canvases by document URI. One custom editor per document, so one slot. */
const views = new Map<string, CanvasView>();

/** In-flight `queryState` calls, keyed by document URI. */
const waiting = new Map<string, (state: Record<string, unknown>) => void>();

/** The custom editor's viewType, kept here so this module need not import
 *  `editor.ts` — which registers with this one, and a cycle between them
 *  would load neither. `editor.ts` builds its own `viewType` from this. */
export const VIEW_TYPE = "mermaid-mcp-canvas.editor";

/** What the port defaults to; the MCP layer's own default matches it. */
export const DEFAULT_PORT = 47821;

/** Let the canvas answer `queryState` for `uri` until the disposable runs. */
export function registerCanvasView(
  uri: vscode.Uri,
  post: CanvasView["post"],
): vscode.Disposable {
  const key = uri.toString();
  views.set(key, { post });
  return {
    dispose: () => {
      if (views.get(key)?.post === post) views.delete(key);
      const resolve = waiting.get(key);
      if (resolve) {
        waiting.delete(key);
        resolve({ error: "The canvas closed before answering." });
      }
    },
  };
}

/** The webview's answer to `queryState` — resolve whoever is waiting on it. */
export function deliverCanvasState(uri: vscode.Uri, state: Record<string, unknown>): void {
  const key = uri.toString();
  const resolve = waiting.get(key);
  if (!resolve) return;
  waiting.delete(key);
  resolve(state);
}

/** The files with an open canvas, for `vscode_status`. */
export function openViews(): string[] {
  return [...views.keys()].map((key) => vscode.Uri.parse(key).fsPath);
}

/**
 * A tool's `path`: absolute, or relative to the first workspace folder —
 * and never outside the folders the person actually opened, unless the file
 * is open in this window right now. The bridge is on by default, so a path
 * that escapes would hand any local process a write anywhere on the disk;
 * an open document is already something the person chose to have in front
 * of them, which is why a loose file in a folder-less window still works.
 */
export function resolveTarget(path: string): vscode.Uri {
  const folders = vscode.workspace.workspaceFolders;
  const target =
    path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path)
      ? vscode.Uri.file(path)
      : folders && folders.length > 0
        ? vscode.Uri.joinPath(folders[0].uri, path)
        : (() => {
            throw new Error("No workspace folder is open — pass an absolute path.");
          })();
  const inside =
    folders?.some((folder) => {
      const root = folder.uri.path.endsWith("/") ? folder.uri.path : `${folder.uri.path}/`;
      return target.path === folder.uri.path || target.path.startsWith(root);
    }) ?? false;
  if (inside) return target;
  const open = vscode.workspace.textDocuments.some(
    (document) => document.uri.toString() === target.toString(),
  );
  if (open) return target;
  if (!folders || folders.length === 0) {
    throw new Error("No workspace folder is open and that file is not open either.");
  }
  throw new Error(`Outside the workspace folders: ${path}`);
}

/** Replace the whole document: the edit a person typing would produce. */
export async function editDocument(
  uri: vscode.Uri,
  code: string,
  save: boolean,
): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), code);
  const applied = await vscode.workspace.applyEdit(edit);
  if (!applied) throw new Error(`VS Code refused the edit to ${uri.fsPath}.`);
  // Typing leaves the buffer dirty, and a dirty document is one VS Code will
  // not silently reload when the file changes under it — so a caller that
  // wants to test the file-watcher path afterwards has to save first.
  if (save) await document.save();
}

/** Open the file on the canvas — beside the current editor when asked. */
export async function openOnCanvas(uri: vscode.Uri, beside: boolean): Promise<void> {
  await vscode.commands.executeCommand(
    "vscode.openWith",
    uri,
    VIEW_TYPE,
    beside ? { viewColumn: vscode.ViewColumn.Beside } : undefined,
  );
}

/**
 * What the open canvas holds, next to what the document holds.
 *
 * The state comes from the webview — the code it has parsed and the nodes it
 * has drawn — so this answers the question a person actually asks: is the
 * picture showing my file? The document text is read after the answer
 * arrives, so a change made while the canvas was thinking is not reported as
 * the canvas being behind.
 */
export async function canvasState(uri: vscode.Uri): Promise<Record<string, unknown>> {
  const key = uri.toString();
  const view = views.get(key);
  if (!view) {
    throw new Error(
      `No Mermaid canvas is open for ${uri.fsPath} — open it first with vscode_open_on_canvas.`,
    );
  }
  const state = await new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(key);
      reject(new Error("The canvas did not answer queryState."));
    }, 5_000);
    waiting.set(key, (answer) => {
      clearTimeout(timer);
      resolve(answer);
    });
    view.post({ type: "queryState" });
  });
  if (typeof state.error === "string") throw new Error(state.error);
  const document = await vscode.workspace.openTextDocument(uri);
  return { documentText: document.getText(), canvas: state };
}

/** Read a JSON request body. */
export function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk: string) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("The request body was not JSON."));
      }
    });
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(text);
}

/**
 * Who is asking, and may they?
 *
 * Loopback is the transport check; the `Origin` header is the browser check.
 * A cross-site page's `fetch` and its form posts always carry `Origin`,
 * while the MCP clients this exists for never do — so refusing any request
 * that arrives with one keeps a web page from editing files through the
 * bridge without costing the real callers anything.
 */
function refused(req: http.IncomingMessage): string | null {
  if (req.headers.origin) return "requests carrying an Origin header are refused";
  const host = req.headers.host ?? "";
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) return "not a localhost Host";
  const remote = req.socket.remoteAddress ?? "";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) {
    return "not a loopback socket";
  }
  return null;
}

/** The MCP layer's `/mcp`, injected by `extension.ts` to keep this module
 *  free of a cycle through `mcpHttp.ts`. */
export type McpHandler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;

async function route(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  mcp: McpHandler | undefined,
): Promise<void> {
  try {
    const bad = refused(req);
    if (bad) {
      send(res, 403, { error: bad });
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/mcp") {
      if (!mcp) {
        send(res, 404, { error: "The MCP endpoint is not available." });
        return;
      }
      await mcp(req, res);
      return;
    }
    if (req.method === "OPTIONS") {
      // No CORS is ever granted: the answer to a preflight is "don't".
      res.writeHead(405).end();
      return;
    }
    if (req.method === "GET" && url.pathname === "/status") {
      send(res, 200, { ok: true, views: openViews() });
      return;
    }
    if (req.method === "POST" && url.pathname === "/open") {
      const body = (await readBody(req)) as Record<string, unknown>;
      await openOnCanvas(resolveTarget(String(body.path ?? "")), body.beside === true);
      send(res, 200, { ok: true });
      return;
    }
    if (req.method === "POST" && url.pathname === "/edit") {
      const body = (await readBody(req)) as Record<string, unknown>;
      await editDocument(
        resolveTarget(String(body.path ?? "")),
        String(body.code ?? ""),
        body.save === true,
      );
      send(res, 200, { ok: true });
      return;
    }
    if (req.method === "GET" && url.pathname === "/canvas") {
      const path = url.searchParams.get("path");
      if (!path) throw new Error("Missing ?path=.");
      send(res, 200, await canvasState(resolveTarget(path)));
      return;
    }
    send(res, 404, { error: `No such bridge route: ${req.method} ${url.pathname}` });
  } catch (err) {
    send(res, 400, { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Start the bridge if a port was configured; do nothing if it was set to 0. */
export function startBridge(context: vscode.ExtensionContext, mcp?: McpHandler): void {
  const configured =
    vscode.workspace.getConfiguration("mermaid-mcp-canvas").get<number>("bridgePort") ??
    DEFAULT_PORT;
  const fromEnv = Number(process.env.MERMAID_MCP_CANVAS_PORT ?? "");
  const port = fromEnv > 0 ? fromEnv : configured;
  if (!port) return;

  const server = http.createServer((req, res) => void route(req, res, mcp));
  server.on("error", (err) => {
    console.error(`[mermaid-mcp-canvas] bridge on 127.0.0.1:${port} failed:`, err);
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`[mermaid-mcp-canvas] bridge listening on http://127.0.0.1:${port}`);
  });
  context.subscriptions.push({ dispose: () => server.close() });
}
