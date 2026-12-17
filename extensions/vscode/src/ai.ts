import * as path from "node:path";
import * as vscode from "vscode";
import {
  answerCall,
  type AcpEngine,
  type AcpLike,
  type AiHostLike,
  type Call,
  type HostInfoLike,
} from "./aiCalls";
import { insideCodeBuddy } from "./hostKind";

/**
 * The extension host's side of Generate.
 *
 * The page in the webview never holds a secret: it sends a connection id and
 * a conversation, and this side adds the credentials, makes the request and
 * streams the answer back (AUTH.local.md in the repository, "The one rule").
 * The logic is the repository's `src/ai/host`, built to `ai-host.cjs` and
 * copied into `media/host/` by scripts/bundle-app.mjs — the same file the
 * desktop app runs. What is particular to VS Code is supplied here:
 *
 *   - secrets in `context.secrets` (SecretStorage, the OS keychain behind
 *     it). Connections themselves stay in the webview's storage and are not
 *     synced between machines — Dario's call, 2026-10-18;
 *   - Node's `fetch`, which VS Code's proxy support covers.
 *
 * The ACP client that borrows CodeBuddy's or OpenCode's own agent is shared
 * with the desktop shell the same way (`AcpHost`, in the same bundle); this
 * file supplies the environment it reads — the document's folder and identity,
 * the workspace state, and the `mermaid-ai.*` settings.
 */

interface SharedHost {
  AiHost: new (env: unknown) => AiHostLike;
  AcpHost: new (env: {
    folder(): string;
    document(): string;
    store: {
      get(key: string): unknown | Promise<unknown>;
      set(key: string, value: unknown): void | Promise<void>;
    };
    command?(engine: AcpEngine): string | undefined;
    opencodeModel?(): string | undefined;
    lockedFolder?(): string | undefined;
  }) => AcpLike & { dispose(): void };
}

let context: vscode.ExtensionContext | null = null;
let host: AiHostLike | null = null;
let shared: SharedHost | null = null;

/** Called once from `activate`, so each webview can attach without threading it through. */
export function setAiContext(ctx: vscode.ExtensionContext): void {
  context = ctx;
}

/** The shared host bundle, loaded on first use. */
function sharedHost(): SharedHost {
  if (shared) return shared;
  if (!context) throw new Error("The extension is not active.");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  shared = require(
    path.join(context.extensionPath, "media", "host", "ai-host.cjs"),
  ) as SharedHost;
  return shared;
}

function aiHost(): AiHostLike {
  if (host) return host;
  if (!context) throw new Error("The extension is not active.");
  const ctx = context;
  const mod = sharedHost();
  host = new mod.AiHost({
    fetch: globalThis.fetch,
    // OAuth sign-in in the system browser, never in a webview of ours
    // (RFC 8252: the extension must not see the password).
    openExternal: async (url: string) => {
      const { protocol } = new URL(url);
      if (protocol !== "https:" && protocol !== "http:") throw new Error("Not a web address.");
      await vscode.env.openExternal(vscode.Uri.parse(url));
    },
    // Before a secret from a vault first goes somewhere: a modal of VS Code's
    // own, which the webview can neither draw nor answer. Dismissing it is no.
    // A certificate or key from a file: VS Code's own dialog, read here, so
    // the webview sees neither the path nor the bytes.
    pickFile: async (request: { title: string; extensions: string[] }) => {
      const [uri] =
        (await vscode.window.showOpenDialog({
          title: request.title,
          canSelectMany: false,
          filters: {
            [request.extensions.map((e) => e.toUpperCase()).join(", ")]: request.extensions,
            "*": ["*"],
          },
        })) ?? [];
      if (!uri) return null;
      const { size } = await vscode.workspace.fs.stat(uri);
      return {
        name: path.basename(uri.fsPath),
        size,
        read: () => Promise.resolve(vscode.workspace.fs.readFile(uri)),
      };
    },
    confirm: async (text: { message: string; detail: string; allow: string }) =>
      (await vscode.window.showWarningMessage(
        text.message,
        { modal: true, detail: text.detail },
        text.allow,
      )) === text.allow,
    secrets: {
      get: (key: string) => Promise.resolve(ctx.secrets.get(key)),
      set: (key: string, value: string) => Promise.resolve(ctx.secrets.store(key, value)),
      delete: (key: string) => Promise.resolve(ctx.secrets.delete(key)),
    },
  });
  return host;
}

/** The workspace folder the canvas's document belongs to, if it has one. */
function folderFor(document?: vscode.Uri): string {
  const folder = document ? vscode.workspace.getWorkspaceFolder(document) : undefined;
  if (folder) return folder.uri.fsPath;
  if (document && document.scheme === "file") return path.dirname(document.fsPath);
  const first = vscode.workspace.workspaceFolders?.[0];
  return first?.uri.fsPath ?? process.cwd();
}

/** The CLI path the person configured for an engine, if any. */
function configured(engine: AcpEngine): string | undefined {
  const key = engine === "opencode" ? "opencodeCommand" : "codebuddyCommand";
  const value = vscode.workspace.getConfiguration("mermaid-ai").get<string>(key);
  return value?.trim() || undefined;
}

/** The model new OpenCode conversations use, if the person named one. */
function opencodeModel(): string | undefined {
  const value = vscode.workspace.getConfiguration("mermaid-ai").get<string>("opencodeModel");
  return value?.trim() || undefined;
}

/** Answer one webview's Generate calls; the dispatch itself is in aiCalls.ts. */
export function attachAi(
  webview: vscode.Webview,
  document?: vscode.Uri,
  documentKey?: string,
): vscode.Disposable {
  if (!context) throw new Error("The extension is not active.");
  const ctx = context;
  const folder = folderFor(document);
  const key = documentKey ?? (document ? document.toString() : "untitled");
  const hostInfo: HostInfoLike = { insideCodeBuddy: insideCodeBuddy(vscode.env) };
  const acp = new (sharedHost().AcpHost)({
    folder: () => folder,
    document: () => key,
    store: {
      get: (key) => ctx.workspaceState.get(key),
      set: async (key, value) => {
        await ctx.workspaceState.update(key, value);
      },
    },
    command: configured,
    opencodeModel,
    ...(hostInfo.insideCodeBuddy ? { lockedFolder: () => folder } : {}),
  });
  const received = webview.onDidReceiveMessage((msg: Call) =>
    answerCall(
      aiHost,
      msg,
      (message) => void webview.postMessage(message),
      acp,
      () => hostInfo,
    ),
  );
  return new vscode.Disposable(() => {
    received.dispose();
    acp.dispose();
  });
}
