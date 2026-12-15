/**
 * Generate answered by an agent that speaks ACP: CodeBuddy's window agent or
 * OpenCode's own.
 *
 * One process per call, aborted by killing it; nothing of the conversation is
 * kept here, so the IDE or app remains the owner of the conversation and of the
 * login. What *is* kept is a choice: the panel names the conversation a
 * document writes into, and the host remembers it per document and engine.
 * A turn with no choice is refused — the panel asks for one instead of joining
 * an idle conversation or starting a new one.
 *
 * The ACP client itself lives beside the VS Code extension
 * (`extensions/vscode/src/acp.ts`, `opencode.ts`) and is bundled into
 * `dist-host/ai-host.cjs` for both hosts to carry — the desktop shell and the
 * extension — so the two answer the same way.
 */
import { existsSync } from "node:fs";
import * as path from "node:path";
import {
  AcpGoneError,
  acpAvailability,
  acpGenerate,
  acpListSessions,
  findCommand,
  liveFolders,
  promptOf,
  windowExists,
} from "../../extensions/vscode/src/acp";
import {
  findOpencode,
  groupByFolder,
  opencodeAvailability,
  opencodeGenerate,
  opencodeListSessions,
} from "../../extensions/vscode/src/opencode";

/** The agents the hosts can borrow, all over ACP. */
export type AcpEngine = "codebuddy" | "opencode";

/** One conversation the Generate panel can write into. */
export interface AcpSessionInfo {
  sessionId: string;
  title: string;
  updatedAt?: string;
  running: boolean;
  /** Chosen earlier, but no longer in the window's list. */
  missing?: boolean;
}

/** The conversations of one CodeBuddy window, named by the folder it has open. */
export interface AcpProjectInfo {
  folder: string;
  name: string;
  sessions: AcpSessionInfo[];
}

/** What the conversation picker shows, and what this document is bound to. */
export interface AcpSessionsInfo {
  projects: AcpProjectInfo[];
  /** Null means no conversation is chosen yet; the panel asks the person to pick one. */
  choice: { folder: string; sessionId?: string } | null;
}

/** "new" starts a fresh conversation on the next turn; an object names an existing one. */
export type AcpChoice = "new" | { folder: string; sessionId: string };

/** A stored choice before it is shown back to the panel. */
type StoredChoice = { folder: string; mode: "session" | "new"; sessionId?: string };

/** Where a host keeps a document's chosen conversation, keyed by engine and document. */
export interface AcpChoiceStore {
  get(key: string): unknown | Promise<unknown>;
  set(key: string, value: unknown): void | Promise<void>;
}

/** What differs between the desktop shell and the VS Code extension. */
export interface AcpHostEnv {
  /** The folder the document belongs to: the default project for a new turn. */
  folder(): string;
  /** Identity of the document whose choice is remembered. */
  document(): string;
  /** Persistent choice storage supplied by the host. */
  store: AcpChoiceStore;
  /** An explicit CLI path; discovery runs when absent. */
  command?(engine: AcpEngine): string | undefined;
  /** The model new OpenCode conversations use, if configured. */
  opencodeModel?(): string | undefined;
}

/** A chosen conversation, remembered per document and engine, never synced. */
function choiceKey(engine: AcpEngine, document: string): string {
  return engine === "codebuddy"
    ? `mermaid-ai.acpChoice:${document}`
    : `mermaid-ai.acpChoice:${engine}:${document}`;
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

export class AcpHost {
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly env: AcpHostEnv) {}

  status(engine: AcpEngine): Promise<{ available: boolean; detail: string }> {
    if (engine === "opencode") {
      return Promise.resolve(opencodeAvailability(findOpencode(this.configured(engine))));
    }
    return Promise.resolve(acpAvailability(this.env.folder(), this.configured(engine)));
  }

  async sessions(engine: AcpEngine, document?: string): Promise<AcpSessionsInfo> {
    const projects = disambiguated(
      engine === "opencode" ? await this.opencodeProjects() : await this.codebuddyProjects(),
    );
    const choice = await this.choice(engine, document);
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

  async choose(engine: AcpEngine, value: unknown, document?: string): Promise<void> {
    if (value === "new") {
      return this.remember(engine, { folder: this.env.folder(), mode: "new" }, document);
    }
    if (value && typeof value === "object") {
      const chosen = value as { folder?: unknown; sessionId?: unknown };
      if (
        typeof chosen.folder === "string" &&
        chosen.folder &&
        typeof chosen.sessionId === "string" &&
        chosen.sessionId
      ) {
        return this.remember(
          engine,
          {
            folder: chosen.folder,
            mode: "session",
            sessionId: chosen.sessionId,
          },
          document,
        );
      }
    }
    throw new Error("Unknown conversation choice.");
  }

  async chat(
    engine: AcpEngine,
    requestId: string,
    messages: unknown[],
    emit: (event: unknown) => void,
    document?: string,
  ): Promise<void> {
    const controller = new AbortController();
    this.running.set(requestId, controller);
    try {
      const choice = await this.choice(engine, document);
      if (!choice) {
        // No conversation was picked for this document: refuse before
        // discovering or starting a CLI, so nothing is opened or created.
        emit({ type: "ai:error", requestId, reason: "no-session", detail: "" });
        return;
      }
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
      const folder = choice.folder;
      if (!this.reachable(engine, folder)) {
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
        sessionId: choice.mode === "session" ? choice.sessionId : undefined,
        newSession: choice.mode === "new",
        onSession: (id: string) => {
          used = id;
        },
        onText: (running: string) => emit({ type: "ai:chunk", requestId, text: running }),
      };
      const text =
        engine === "opencode"
          ? await opencodeGenerate({ command, ...turn, model: this.env.opencodeModel?.() })
          : await acpGenerate({ command, ...turn });
      // The new conversation exists now: bind this document to it, so the
      // next turn continues the thread instead of starting another.
      if (choice.mode === "new" && used) {
        await this.remember(engine, { folder, mode: "session", sessionId: used }, document);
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
    const sessions = await opencodeListSessions({ command, folder: this.env.folder() });
    return groupByFolder(sessions, this.env.folder()).slice(0, 12);
  }

  /** The bucket a choice is stored under: the active document, or the host's own. */
  private documentKey(document?: string): string {
    return document && document.trim() ? document : this.env.document();
  }

  private async choice(engine: AcpEngine, document?: string): Promise<StoredChoice | null> {
    const stored = await this.env.store.get(choiceKey(engine, this.documentKey(document)));
    if (!stored || typeof stored !== "object") return null;
    const value = stored as { folder?: unknown; mode?: unknown; sessionId?: unknown };
    if (typeof value.folder !== "string" || !value.folder) return null;
    if (value.mode === "new") return { folder: value.folder, mode: "new" };
    if (value.mode === "session" && typeof value.sessionId === "string" && value.sessionId) {
      return { folder: value.folder, mode: "session", sessionId: value.sessionId };
    }
    return null;
  }

  private async remember(
    engine: AcpEngine,
    choice: StoredChoice | null,
    document?: string,
  ): Promise<void> {
    await this.env.store.set(
      choiceKey(engine, this.documentKey(document)),
      choice ?? undefined,
    );
  }

  private configured(engine: AcpEngine): string | undefined {
    const value = this.env.command?.(engine);
    return value?.trim() || undefined;
  }
}
