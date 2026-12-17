import { vscodeApi } from "../host";
import { hostDocId, useWorkspace } from "../workspace";
import type { Connection } from "./host/connection";
import type { HostEvent, ImportResult } from "./host/core";
import { ServerError, type Reachability } from "./server";
import type { AiProvider, ChatMessage, GenerateOptions } from "./types";

/**
 * The page's side of Generate's host engine: one interface over the two
 * pipes a host can offer — Electron's IPC (`window.mermaid-ai.ai`, desktop/
 * preload.cjs) and a VS Code webview's `postMessage` (extensions/vscode/src/
 * ai.ts). The host keeps the secrets and makes the requests; this side only
 * describes connections and receives text (AUTH.local.md, "The one rule").
 */

export type HostProbe =
  Reachability | { state: "invalid"; problem: string } | { state: "vault"; detail: string };

/** One CodeBuddy conversation the Generate panel can write into. */
export interface AcpConversation {
  sessionId: string;
  title: string;
  updatedAt?: string;
  running: boolean;
  /** Chosen earlier, but no longer in the window's list. */
  missing?: boolean;
}

/** The conversations of one CodeBuddy window, named by the folder it has open. */
export interface AcpProject {
  folder: string;
  name: string;
  sessions: AcpConversation[];
}

/** What the conversation picker shows, and what this document is bound to. */
export interface AcpSessions {
  projects: AcpProject[];
  /** Null means no conversation is chosen yet; the panel asks the person to pick one. */
  choice: { folder: string; sessionId?: string } | null;
  /** The folder this document belongs to. */
  folder?: string;
  /** False when no CodeBuddy window has that folder open. */
  folderOpen?: boolean;
}

/** "new" starts a fresh conversation on the next turn; an object names an existing one. */
export type AcpChoice = "new" | { folder: string; sessionId: string };

/** The agents the extension can borrow, all over ACP. */
export type AcpEngine = "codebuddy" | "opencode";

/** Which editor or app is hosting this page, for the choices it constrains. */
export interface HostInfo {
  /**
   * True when the page runs inside CodeBuddy itself. The Generate panel then
   * stays on CodeBuddy's own agent and the current project: no engine picker,
   * no other project's conversations.
   */
  insideCodeBuddy: boolean;
}

export interface HostAi {
  /** Which host this page is in, when the host can say. */
  hostInfo?(): Promise<HostInfo>;
  /** The connections, vaults among them, and the page's language for the host's own questions. */
  setConnections(list: Connection[], locale: string): Promise<void>;
  setSecret(id: string, field: string, value: string | null): Promise<void>;
  secretFields(id: string): Promise<string[]>;
  canKeepSecrets(): Promise<boolean>;
  probe(id: string): Promise<HostProbe>;
  chat(requestId: string, id: string, model: string, messages: ChatMessage[]): Promise<void>;
  cancel(requestId: string): void;
  /** OAuth: runs the whole sign-in in the host; progress arrives as `ai:auth` events. */
  signIn(id: string): Promise<void>;
  cancelSignIn(id: string): void;
  signOut(id: string): Promise<void>;
  authStatus(id: string): Promise<AuthStatus>;
  /** A certificate or key from a file the person picks in the host's dialog; never its contents. */
  importSecretFile(id: string, field: string): Promise<ImportResult>;
  /** Let a vault secret go to its service: the host asks in its own window, then reads it once. */
  authorizeVaultSecret(id: string, field: string): Promise<{ ok: true } | { problem: string }>;
  /** Which of a connection's vault secrets are authorized as they stand. */
  vaultAuthorized(id: string): Promise<string[]>;
  /**
   * CodeBuddy's own agent, reached over ACP by the host (`AcpHost` in
   * `src/ai/acpHost.ts`, carried by both the desktop shell and the VS Code
   * extension host). Absent in a plain browser tab.
   */
  acpStatus?(engine?: AcpEngine): Promise<{ available: boolean; detail: string }>;
  /** The conversations the picker can offer, grouped by the project that owns them. */
  acpSessions?(engine?: AcpEngine, document?: string): Promise<AcpSessions>;
  /** Remember which conversation this document writes into. */
  acpChoose?(choice: AcpChoice, engine?: AcpEngine, document?: string): Promise<void>;
  acpChat?(
    requestId: string,
    messages: ChatMessage[],
    engine?: AcpEngine,
    document?: string,
  ): Promise<void>;
  acpCancel?(requestId: string, engine?: AcpEngine): void;
  onEvent(callback: (event: HostEvent) => void): () => void;
}

/** All the page may know about a sign-in: whether, and until when. */
export interface AuthStatus {
  signedIn: boolean;
  expiresAt?: number;
}

let webviewAi: HostAi | null = null;

/** The host's Generate interface, or null in a plain browser tab. */
export function hostAi(): HostAi | null {
  const desktop = (globalThis as { mermaidAi?: { ai?: HostAi } }).mermaidAi?.ai;
  if (desktop) return desktop;
  const vscode = vscodeApi();
  if (!vscode) return null;
  webviewAi ??= overWebview(vscode);
  return webviewAi;
}

/**
 * The identity the host keeps a diagram's conversation choice under.
 *
 * The host's own document keeps using its own key, so a `.mmd` file or a
 * fence panel remembers its conversation across reloads. A document opened
 * inside the canvas (a scratch tab opened from an answer) has no host file:
 * its workspace id, or its path on the desktop, keeps its choice separate
 * from its neighbours instead of sharing one dropdown across every tab.
 */
export function conversationDocumentKey(): string | undefined {
  const { docs, activeId } = useWorkspace.getState();
  const active = docs.find((d) => d.id === activeId);
  if (!active || active.id === hostDocId()) return undefined;
  return active.path ?? `doc:${active.id}`;
}

/**
 * The same interface over a webview: a call is a message with an id, and the
 * extension answers with `ai:result` under that id. Streaming arrives as
 * `ai:event` messages, the same events the desktop sends over IPC.
 */
function overWebview(vscode: { postMessage(message: unknown): void }): HostAi {
  let seq = 0;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Set<(event: HostEvent) => void>();

  window.addEventListener("message", (e: MessageEvent) => {
    const msg = e.data as {
      type?: unknown;
      callId?: number;
      ok?: boolean;
      value?: unknown;
      error?: string;
      event?: HostEvent;
    };
    if (msg?.type === "ai:result" && typeof msg.callId === "number") {
      const call = pending.get(msg.callId);
      if (!call) return;
      pending.delete(msg.callId);
      if (msg.ok) call.resolve(msg.value);
      else call.reject(new Error(msg.error ?? "The extension could not do that."));
    } else if (msg?.type === "ai:event" && msg.event) {
      for (const listener of listeners) listener(msg.event);
    }
  });

  const call = <T>(method: string, args: unknown[]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const callId = ++seq;
      pending.set(callId, { resolve: resolve as (v: unknown) => void, reject });
      vscode.postMessage({ type: "ai:call", callId, method, args });
    });

  return {
    hostInfo: () => call("hostInfo", []),
    setConnections: (list, locale) => call("setConnections", [list, locale]),
    setSecret: (id, field, value) => call("setSecret", [id, field, value]),
    secretFields: (id) => call("secretFields", [id]),
    canKeepSecrets: () => call("canKeepSecrets", []),
    probe: (id) => call("probe", [id]),
    chat: (requestId, id, model, messages) => call("chat", [requestId, id, model, messages]),
    cancel: (requestId) => void call("cancel", [requestId]),
    signIn: (id) => call("signIn", [id]),
    cancelSignIn: (id) => void call("cancelSignIn", [id]),
    signOut: (id) => call("signOut", [id]),
    authStatus: (id) => call("authStatus", [id]),
    importSecretFile: (id, field) => call("importSecretFile", [id, field]),
    authorizeVaultSecret: (id, field) => call("authorizeVaultSecret", [id, field]),
    vaultAuthorized: (id) => call("vaultAuthorized", [id]),
    acpStatus: (engine) => call("acpStatus", [engine]),
    acpSessions: (engine, document) => call("acpSessions", [engine, document]),
    acpChoose: (choice, engine, document) =>
      call<void>("acpChoose", [engine, choice, document]),
    acpChat: (requestId, messages, engine, document) =>
      call("acpChat", [engine, requestId, messages, document]),
    acpCancel: (requestId, engine) => void call("acpCancel", [engine, requestId]),
    onEvent: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}

function abortError(): DOMException {
  return new DOMException("Generation cancelled", "AbortError");
}

let requestSeq = 0;

function nextRequestId(): string {
  return `r${Date.now().toString(36)}-${++requestSeq}`;
}

/**
 * One turn over whichever pipe the host answered on: the text arrives as
 * `ai:chunk`, then exactly one of `ai:done` or `ai:error` with the same
 * request id. Cancelling is the pipe's own business, handed in as `cancel`.
 */
function answered(
  ai: HostAi,
  requestId: string,
  send: () => Promise<void>,
  cancel: () => void,
  options?: GenerateOptions,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const stop = ai.onEvent((event) => {
      if (event.type === "ai:auth" || event.requestId !== requestId) return;
      if (event.type === "ai:chunk") {
        options?.onToken?.(event.text);
        return;
      }
      stop();
      options?.signal?.removeEventListener("abort", onAbort);
      if (event.type === "ai:done") resolve(event.text);
      else if (event.reason === "aborted") reject(abortError());
      else reject(new ServerError(event.detail || event.reason, event.reason as never));
    });
    const onAbort = () => cancel();
    options?.signal?.addEventListener("abort", onAbort);
    send().catch((err: unknown) => {
      stop();
      options?.signal?.removeEventListener("abort", onAbort);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

/**
 * A Generate engine that runs in the host, over one of its connections.
 * To the store it is one more `AiProvider`: the prompt, the retries and the
 * turn handling do not know the request left the page.
 */
export function hostProvider(
  ai: HostAi,
  connectionId: string,
  model: string,
  /** Resolves once the host knows the connection as it stands (engine.ts). */
  ready: () => Promise<void> = () => Promise.resolve(),
): AiProvider {
  return {
    kind: "host",
    available: () => model !== "",
    async generate(chat: ChatMessage[], options?: GenerateOptions): Promise<string> {
      if (options?.signal?.aborted) throw abortError();
      if (!model) throw new ServerError("No model is chosen.", "no-model");
      await ready();
      const requestId = nextRequestId();
      return answered(
        ai,
        requestId,
        () => ai.chat(requestId, connectionId, model, chat),
        () => ai.cancel(requestId),
        options,
      );
    },
  };
}

/**
 * Generate answered by CodeBuddy's own agent, over ACP.
 *
 * There is no connection and no model to choose: the IDE is already signed
 * in, and the conversation carries its own model. The turn lands in the
 * conversation the panel picked for this document; without a pick the host
 * refuses the turn and the panel asks for one.
 */
export function acpProvider(
  ai: HostAi,
  engine: AcpEngine = "codebuddy",
  document: () => string | undefined = conversationDocumentKey,
): AiProvider {
  return {
    kind: "acp",
    available: () => typeof ai.acpChat === "function",
    async generate(chat: ChatMessage[], options?: GenerateOptions): Promise<string> {
      if (options?.signal?.aborted) throw abortError();
      if (!ai.acpChat) throw new ServerError("No agent is available here.", "down");
      const requestId = nextRequestId();
      return answered(
        ai,
        requestId,
        () => ai.acpChat!(requestId, chat, engine, document()),
        () => ai.acpCancel?.(requestId, engine),
        options,
      );
    },
  };
}
