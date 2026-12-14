import { existsSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  AcpGoneError,
  acpAvailability,
  acpGenerate,
  acpListSessions,
  findCommand,
  liveFolders,
  promptOf,
  windowExists,
} from "./acp";
import {
  answerCall,
  type AcpEngine,
  type AcpLike,
  type AiHostLike,
  type Call,
} from "./aiCalls";
import {
  findOpencode,
  groupByFolder,
  opencodeAvailability,
  opencodeGenerate,
  opencodeListSessions,
} from "./opencode";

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

/** The shape the panel reads; kept in step with `AcpSessions` in `src/ai/hostBridge.ts`. */
interface AcpSessionInfo {
  sessionId: string;
  title: string;
  updatedAt?: string;
  running: boolean;
  /** Chosen earlier, but no longer in the list. */
  missing?: boolean;
}

interface AcpProjectInfo {
  folder: string;
  name: string;
  sessions: AcpSessionInfo[];
}

interface AcpSessionsInfo {
  projects: AcpProjectInfo[];
  choice: { folder: string; sessionId?: string } | null;
}

/** Where a document's turn goes: one conversation, a fresh one, or the next idle one. */
type AcpChoice = { folder: string; mode: "session" | "new"; sessionId?: string };

/** A chosen conversation, remembered per document and engine, never synced. */
function choiceKey(engine: AcpEngine, document: string): string {
  return engine === "codebuddy"
    ? `mermaid-mcp-canvas.acpChoice:${document}`
    : `mermaid-mcp-canvas.acpChoice:${engine}:${document}`;
}

/** Two projects with the same folder name are shown by their full path. */
function disambiguated(projects: AcpProjectInfo[]): AcpProjectInfo[] {
  const counts = new Map<string, number>();
  for (const project of projects) {
    counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
  }
  return projects.map((project) =>
    (counts.get(project.name) ?? 0) > 1 ? { ...project, name: project.folder } : project,
  );
}

/**
 * Generate answered by an agent that speaks ACP: CodeBuddy's window agent or
 * OpenCode's own.
 *
 * One process per call, aborted by killing it; nothing of the conversation is
 * kept here, so the IDE remains the owner of the conversation and of the
 * login. What *is* kept is a choice: the panel may name the conversation a
 * document writes into, and this remembers it per document and engine. Without
 * a choice the turn joins the newest idle conversation CodeBuddy has, or the
 * newest conversation of the folder in OpenCode.
 */
class AcpTurns implements AcpLike {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly folder: string,
    private readonly document: string,
    private readonly state: vscode.Memento,
  ) {}

  status(engine: AcpEngine): Promise<{ available: boolean; detail: string }> {
    if (engine === "opencode") {
      return Promise.resolve(opencodeAvailability(findOpencode(this.configured(engine))));
    }
    return Promise.resolve(acpAvailability(this.folder, this.configured(engine)));
  }

  async sessions(engine: AcpEngine): Promise<AcpSessionsInfo> {
    const projects = disambiguated(
      engine === "opencode" ? await this.opencodeProjects() : await this.codebuddyProjects(),
    );
    const choice = this.choice(engine);
    if (choice) {
      let project = projects.find((p) => p.folder === choice.folder);
      if (!project) {
        project = { folder: choice.folder, name: choice.folder, sessions: [] };
        projects.push(project);
      }
      if (
        choice.mode === "session" &&
        choice.sessionId &&
        !project.sessions.some((s) => s.sessionId === choice.sessionId)
      ) {
        // Still shown, so the person can see what this document was bound to
        // and pick again, instead of the panel quietly choosing for them.
        project.sessions.unshift({
          sessionId: choice.sessionId,
          title: "",
          running: false,
          missing: true,
        });
      }
    }
    return {
      projects,
      choice: choice
        ? {
            folder: choice.folder,
            sessionId: choice.mode === "session" ? choice.sessionId : undefined,
          }
        : null,
    };
  }

  async choose(engine: AcpEngine, value: unknown): Promise<void> {
    if (value === "auto") return this.remember(engine, null);
    if (value === "new") return this.remember(engine, { folder: this.folder, mode: "new" });
    if (value && typeof value === "object") {
      const chosen = value as { folder?: unknown; sessionId?: unknown };
      if (
        typeof chosen.folder === "string" &&
        chosen.folder &&
        typeof chosen.sessionId === "string" &&
        chosen.sessionId
      ) {
        return this.remember(engine, {
          folder: chosen.folder,
          mode: "session",
          sessionId: chosen.sessionId,
        });
      }
    }
    throw new Error("Unknown conversation choice.");
  }

  async chat(
    engine: AcpEngine,
    requestId: string,
    messages: unknown[],
    emit: (event: unknown) => void,
  ): Promise<void> {
    const controller = new AbortController();
    this.running.set(requestId, controller);
    try {
      const command =
        engine === "opencode"
          ? findOpencode(this.configured(engine))
          : findCommand(this.configured(engine));
      if (!command) {
        throw new Error(
          engine === "opencode"
            ? "The OpenCode CLI was not found."
            : "The CodeBuddy CLI (buddycn) was not found.",
        );
      }
      const choice = this.choice(engine);
      const folder = choice?.folder ?? this.folder;
      if (choice && !this.reachable(engine, folder)) {
        // Sending anyway would let the CLI fall back to another window or
        // project and write into a conversation this document never named.
        emit({ type: "ai:error", requestId, reason: "folder-gone", detail: "" });
        return;
      }
      let used: string | null = null;
      const turn = {
        folder,
        prompt: promptOf(messages as Array<{ role: string; content: string }>),
        signal: controller.signal,
        sessionId: choice?.mode === "session" ? choice.sessionId : undefined,
        newSession: choice?.mode === "new",
        onSession: (id: string) => {
          used = id;
        },
        onText: (running: string) => emit({ type: "ai:chunk", requestId, text: running }),
      };
      const text =
        engine === "opencode"
          ? await opencodeGenerate({ command, ...turn, model: this.opencodeModel() })
          : await acpGenerate({ command, ...turn });
      // The new conversation exists now: bind this document to it, so the
      // next turn continues the thread instead of starting another.
      if (choice?.mode === "new" && used) {
        await this.remember(engine, { folder, mode: "session", sessionId: used });
      }
      emit({ type: "ai:done", requestId, text });
    } catch (err) {
      if (controller.signal.aborted)
        emit({ type: "ai:error", requestId, reason: "aborted", detail: "" });
      else if (err instanceof AcpGoneError)
        emit({ type: "ai:error", requestId, reason: err.reason, detail: "" });
      else {
        const detail = err instanceof Error ? err.message : String(err);
        const auth = engine === "opencode" && /authentication required/i.test(detail);
        emit({ type: "ai:error", requestId, reason: auth ? "auth" : "acp", detail });
      }
    } finally {
      this.running.delete(requestId);
    }
  }

  cancel(_engine: AcpEngine, requestId: string): void {
    this.running.get(requestId)?.abort();
  }

  dispose(): void {
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
  }

  /** Whether the project a chosen conversation belongs to is still there. */
  private reachable(engine: AcpEngine, folder: string): boolean {
    return engine === "opencode" ? existsSync(folder) : windowExists(folder);
  }

  /** CodeBuddy publishes one endpoint per window; each lists its own folder. */
  private async codebuddyProjects(): Promise<AcpProjectInfo[]> {
    const command = findCommand(this.configured("codebuddy"));
    if (!command) throw new Error("The CodeBuddy CLI (buddycn) was not found.");
    const projects: AcpProjectInfo[] = [];
    for (const folder of liveFolders().slice(0, 8)) {
      try {
        const sessions = await acpListSessions({ command, folder });
        projects.push({ folder, name: path.basename(folder) || folder, sessions });
      } catch {
        // A window that will not list is not a reason to hide the others.
      }
    }
    return projects;
  }

  /** OpenCode keeps one global list, each conversation carrying its folder. */
  private async opencodeProjects(): Promise<AcpProjectInfo[]> {
    const command = findOpencode(this.configured("opencode"));
    if (!command) throw new Error("The OpenCode CLI was not found.");
    const sessions = await opencodeListSessions({ command, folder: this.folder });
    return groupByFolder(sessions, this.folder).slice(0, 12);
  }

  private choice(engine: AcpEngine): AcpChoice | null {
    const stored = this.state.get<unknown>(choiceKey(engine, this.document));
    if (!stored || typeof stored !== "object") return null;
    const value = stored as { folder?: unknown; mode?: unknown; sessionId?: unknown };
    if (typeof value.folder !== "string" || !value.folder) return null;
    if (value.mode === "new") return { folder: value.folder, mode: "new" };
    if (value.mode === "session" && typeof value.sessionId === "string" && value.sessionId) {
      return { folder: value.folder, mode: "session", sessionId: value.sessionId };
    }
    return null;
  }

  private async remember(engine: AcpEngine, choice: AcpChoice | null): Promise<void> {
    await this.state.update(choiceKey(engine, this.document), choice ?? undefined);
  }

  /** The model new OpenCode conversations use, if the person named one. */
  private opencodeModel(): string | undefined {
    const value = vscode.workspace
      .getConfiguration("mermaid-mcp-canvas")
      .get<string>("opencodeModel");
    return value?.trim() || undefined;
  }

  private configured(engine: AcpEngine): string | undefined {
    const key = engine === "opencode" ? "opencodeCommand" : "codebuddyCommand";
    const value = vscode.workspace.getConfiguration("mermaid-mcp-canvas").get<string>(key);
    return value?.trim() || undefined;
  }
}

/** Answer one webview's Generate calls; the dispatch itself is in aiCalls.ts. */
export function attachAi(webview: vscode.Webview, document?: vscode.Uri): vscode.Disposable {
  if (!context) throw new Error("The extension is not active.");
  const acp = new AcpTurns(
    folderFor(document),
    document ? document.toString() : "untitled",
    context.workspaceState,
  );
  const received = webview.onDidReceiveMessage((msg: Call) =>
    answerCall(aiHost, msg, (message) => void webview.postMessage(message), acp),
  );
  return new vscode.Disposable(() => {
    received.dispose();
    acp.dispose();
  });
}
