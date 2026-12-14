import * as path from "node:path";
import * as vscode from "vscode";
import { acpAvailability, acpGenerate, findCommand, promptOf } from "./acp";
import { answerCall, type AcpLike, type AiHostLike, type Call } from "./aiCalls";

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
 */

let context: vscode.ExtensionContext | null = null;
let host: AiHostLike | null = null;

/** Called once from `activate`, so each webview can attach without threading it through. */
export function setAiContext(ctx: vscode.ExtensionContext): void {
  context = ctx;
}

function aiHost(): AiHostLike {
  if (host) return host;
  if (!context) throw new Error("The extension is not active.");
  const ctx = context;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(path.join(ctx.extensionPath, "media", "host", "ai-host.cjs")) as {
    AiHost: new (env: unknown) => AiHostLike;
  };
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

/**
 * Generate answered by CodeBuddy itself.
 *
 * The window publishes an endpoint for its workspace and the CLI speaks ACP
 * in front of it (`acp.ts`). One process per turn, aborted by killing it;
 * nothing is kept between turns, so the IDE remains the owner of the
 * conversation and of the login.
 */
class AcpTurns implements AcpLike {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly folder: string) {}

  status(): Promise<{ available: boolean; detail: string }> {
    return Promise.resolve(acpAvailability(this.folder, this.configured()));
  }

  async chat(
    requestId: string,
    messages: unknown[],
    mode: "edit" | "read",
    emit: (event: unknown) => void,
  ): Promise<void> {
    const controller = new AbortController();
    this.running.set(requestId, controller);
    try {
      const command = findCommand(this.configured());
      if (!command) throw new Error("The CodeBuddy CLI (buddycn) was not found.");
      const text = await acpGenerate({
        command,
        folder: this.folder,
        prompt: promptOf(messages as Array<{ role: string; content: string }>, mode),
        signal: controller.signal,
        onText: (running) => emit({ type: "ai:chunk", requestId, text: running }),
      });
      emit({ type: "ai:done", requestId, text });
    } catch (err) {
      if (controller.signal.aborted)
        emit({ type: "ai:error", requestId, reason: "aborted", detail: "" });
      else {
        emit({
          type: "ai:error",
          requestId,
          reason: "acp",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      this.running.delete(requestId);
    }
  }

  cancel(requestId: string): void {
    this.running.get(requestId)?.abort();
  }

  dispose(): void {
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
  }

  private configured(): string | undefined {
    const value = vscode.workspace
      .getConfiguration("mermaid-mcp-canvas")
      .get<string>("codebuddyCommand");
    return value?.trim() || undefined;
  }
}

/** Answer one webview's Generate calls; the dispatch itself is in aiCalls.ts. */
export function attachAi(webview: vscode.Webview, document?: vscode.Uri): vscode.Disposable {
  const acp = new AcpTurns(folderFor(document));
  const received = webview.onDidReceiveMessage((msg: Call) =>
    answerCall(aiHost, msg, (message) => void webview.postMessage(message), acp),
  );
  return new vscode.Disposable(() => {
    received.dispose();
    acp.dispose();
  });
}
