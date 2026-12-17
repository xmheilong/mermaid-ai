/**
 * Generate answered by the CodeBuddy agent in this IDE.
 *
 * CodeBuddy publishes one conversation endpoint per window under
 * `~/.codebuddy/ide-acp`, and its own CLI speaks ACP (Agent Client Protocol)
 * over stdio in front of it: `buddycn --acp <folder>` attaches to the
 * conversation of the IDE window that has that folder open, and answers the
 * ACP handshake itself. So this is an ACP client, not a second bridge — the
 * protocol, the login and the conversation all stay CodeBuddy's.
 *
 * One turn is one process: initialize, open the conversation the panel chose
 * (an existing one by id, or a fresh one when asked), then prompt and read the
 * agent's message chunks until the turn ends. A turn with no chosen
 * conversation is refused before any process starts. Nothing of the
 * conversation is kept here, and the diagram never leaves the machine.
 */
import { spawn } from "node:child_process";
import {
  accessSync,
  constants,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";

/** The conversation endpoint a CodeBuddy window publishes for its CLI. */
export interface AcpEndpoint {
  socket: string;
  token: string;
  cwd: string;
  pid: number;
  updatedAt: number;
}

/** Whether this window can answer a Generate turn through CodeBuddy. */
export interface AcpAvailability {
  available: boolean;
  /** The reason, for the panel to show, when `available` is false. */
  detail: string;
}

/** One conversation the Generate panel can put a turn into. */
export interface AcpSessionInfo {
  sessionId: string;
  title: string;
  updatedAt?: string;
  running: boolean;
  /** OpenCode files every conversation under the folder it was started in. */
  cwd?: string;
}

/** A conversation that could not be started because the window or thread is gone. */
export class AcpGoneError extends Error {
  constructor(
    readonly reason: "session-gone" | "folder-gone",
    message: string,
  ) {
    super(message);
    this.name = "AcpGoneError";
  }
}

/** How long a turn may take before it is treated as hung. */
export const TURN_TIMEOUT_MS = 5 * 60_000;

/** The handshake and the conversation lookups are quick; a turn is not. */
const HANDSHAKE_TIMEOUT_MS = 15_000;

/** How long the CLI gets to cancel a turn before the process is killed. */
const CANCEL_GRACE_MS = 750;

/**
 * The folder CodeBuddy files its endpoints in.
 *
 * `~/.codebuddy` is the data directory the CLI itself reads; it is not the
 * `~/.config` directory the window keeps its state in, and the two are easy
 * to confuse.
 */
export function endpointDirectory(): string {
  return path.join(homedir(), ".codebuddy", "ide-acp");
}

/** How often the stale-endpoint sweep may delete from the directory. */
export const SWEEP_INTERVAL_MS = 30_000;

let lastSweep = Number.NEGATIVE_INFINITY;

/**
 * Delete endpoint files whose window has died.
 *
 * CodeBuddy publishes one file per window and leaves it behind when the
 * window goes, so every restart adds a corpse. The extension already treats
 * every dead file as not an endpoint, so reaping them is safe — with one
 * conservative rule: a file is deleted only when it parses as JSON, its
 * `pid` is a number, and `kill(pid, 0)` says that process is gone. A file
 * mid-write, one that will not parse, or one whose pid belongs to someone
 * else (`EPERM`: running but not ours) is left for the next sweep.
 *
 * Throttled, because `readEndpoints` runs on every status check and
 * listing; the directory is small, so a sweep at most once a half minute
 * catches corpses the moment they matter.
 *
 * Returns how many files were removed.
 */
export function sweepStale(dir: string, names: string[], now = Date.now()): number {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return 0;
  lastSweep = now;
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    let raw: { pid?: unknown };
    try {
      raw = JSON.parse(readFileSync(path.join(dir, name), "utf8")) as { pid?: unknown };
    } catch {
      continue; // Mid-write or not JSON: not one of ours to delete.
    }
    if (typeof raw?.pid !== "number" || alive(raw.pid)) continue;
    try {
      unlinkSync(path.join(dir, name));
      removed++;
    } catch {
      // Already gone by the time we reached it: that still counts as swept.
      removed++;
    }
  }
  return removed;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // A process owned by someone else is running, not gone.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function resolved(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/**
 * Every published conversation endpoint whose window is still running.
 *
 * `~/.codebuddy/ide-acp` is written by each CodeBuddy window and left behind
 * when one dies, so a file whose `pid` is gone is not an endpoint. Its `cwd`
 * may be empty — a window with no folder open still answers, it is simply not
 * the window a folder match is looking for. The dead files are also the
 * extension's to reap: `sweepStale` deletes them, throttled, so the
 * directory does not grow one corpse per restart.
 */
function readEndpoints(): AcpEndpoint[] {
  const dir = endpointDirectory();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  sweepStale(dir, names);
  const out: AcpEndpoint[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(
        readFileSync(path.join(endpointDirectory(), name), "utf8"),
      ) as Partial<AcpEndpoint>;
      if (
        typeof raw.socket !== "string" ||
        typeof raw.token !== "string" ||
        typeof raw.pid !== "number" ||
        !raw.socket ||
        !alive(raw.pid)
      ) {
        continue;
      }
      out.push({
        socket: raw.socket,
        token: raw.token,
        cwd: resolved(typeof raw.cwd === "string" ? raw.cwd : ""),
        pid: raw.pid,
        updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
      });
    } catch {
      // A file being written is not an endpoint yet.
    }
  }
  return out;
}

/**
 * The endpoint of the window that has `folder` open, or null.
 *
 * Several windows (and several workspaces) publish at once. The CLI itself
 * only matches a published `cwd` exactly, so a window of a workspace that
 * contains `folder` is the one to attach to, and the caller passes that
 * window's own `cwd` to the CLI. The deepest published folder wins.
 */
export function findEndpoint(folder: string, exact = false): AcpEndpoint | null {
  const target = resolved(folder);
  const found = readEndpoints().filter((e) => {
    if (!e.cwd) return false;
    if (exact) return e.cwd === target;
    return (
      e.cwd === target || target.startsWith(e.cwd.endsWith(path.sep) ? e.cwd : e.cwd + path.sep)
    );
  });
  found.sort((a, b) => b.cwd.length - a.cwd.length || b.updatedAt - a.updatedAt);
  return found[0] ?? null;
}

/**
 * The folder each live window has open, most recently used first.
 *
 * A window without a folder publishes an empty `cwd`; it is left out, because
 * there is no folder to name it by and no conversation to show under it.
 */
export function liveFolders(): string[] {
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const endpoint of readEndpoints().sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!endpoint.cwd || seen.has(endpoint.cwd)) continue;
    seen.add(endpoint.cwd);
    folders.push(endpoint.cwd);
  }
  return folders;
}

/** Whether a window still has exactly this folder open. */
export function windowExists(folder: string): boolean {
  const target = resolved(folder);
  return readEndpoints().some((endpoint) => endpoint.cwd === target);
}

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function onPath(name: string): string | null {
  if (name.includes("/") || name.includes("\\")) return isExecutable(name) ? name : null;
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat", ".ps1"] : [""];
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const extension of extensions) {
      const candidate = path.join(dir, name + extension);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * The CodeBuddy CLI to speak ACP to.
 *
 * The setting wins; otherwise the names CodeBuddy installs its command under
 * are tried, and finally the `bin/` that sits beside the binary of the IDE
 * this extension is running in — which is how a window knows its own CLI even
 * when the command was never added to PATH.
 */
export function findCommand(explicit?: string): string | null {
  if (explicit) return onPath(explicit);
  for (const name of ["buddycn", "codebuddy", "buddy"]) {
    const found = onPath(name);
    if (found) return found;
  }
  const beside = path.dirname(process.execPath);
  for (const candidate of [
    path.join(beside, "bin", "buddycn"),
    path.join(beside, "..", "bin", "buddycn"),
  ]) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function acpAvailability(
  folder: string,
  explicit?: string,
  exact = false,
): AcpAvailability {
  if (!findCommand(explicit)) {
    return {
      available: false,
      detail: "no-cli",
    };
  }
  // Only a window that has this folder open can answer. Without one, the CLI
  // would attach to — or launch — another window, so the engine is reported
  // unavailable rather than letting a turn pull up a window the person did
  // not open.
  return findEndpoint(folder, exact)
    ? { available: true, detail: "" }
    : { available: false, detail: "no-window" };
}

/**
 * How to ask the CLI to attach to a conversation, or null when no CodeBuddy
 * window is running to attach to.
 *
 * The CLI matches `--acp <folder>` only against a window whose published
 * `cwd` is exactly that path; any other path — a subfolder, a folder nobody
 * has open — makes it launch a new CodeBuddy IDE window instead of
 * attaching. So the window's own `cwd` is what is named. When no window has
 * this folder open, nothing is returned: a bare `--acp` would make the CLI
 * attach to — or launch — the most recently used window (usually one with no
 * folder, i.e. the home directory), and that is exactly the window opening
 * the extension must not start. Callers must not spawn the CLI on a null.
 */
export function attachArgs(folder: string, exact = false): string[] | null {
  const endpoint = findEndpoint(folder, exact);
  return endpoint ? ["--acp", endpoint.cwd] : null;
}

function noWindow(): AcpGoneError {
  return new AcpGoneError(
    "folder-gone",
    "No CodeBuddy window is running — start CodeBuddy and try again.",
  );
}

/** How long listing the conversations of a window may take. */
const LIST_TIMEOUT_MS = 8_000;

export interface AcpListRequest {
  command: string;
  /** The folder whose window is asked; the CLI attaches to it by name. */
  folder: string;
  /** Only attach to a window whose published cwd is exactly this folder. */
  exact?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Overridden by the tests, which run a fake CLI under the same node. */
  args?: string[];
}

function sessionInfo(raw: unknown): AcpSessionInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as {
    sessionId?: unknown;
    title?: unknown;
    updatedAt?: unknown;
    running?: unknown;
    cwd?: unknown;
  };
  if (typeof value.sessionId !== "string" || !value.sessionId) return null;
  return {
    sessionId: value.sessionId,
    title: typeof value.title === "string" ? value.title : "",
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : undefined,
    running: value.running === true,
    cwd: typeof value.cwd === "string" && value.cwd ? value.cwd : undefined,
  };
}

/**
 * The conversations of the window that has `folder` open.
 *
 * One process per listing, as for a turn: the CLI attaches to that window by
 * folder, `session/list` reads its conversations and the process is closed.
 * The list therefore belongs to one project — the window resolves the folder —
 * which is exactly the grouping the Generate panel shows.
 */
export async function acpListSessions(request: AcpListRequest): Promise<AcpSessionInfo[]> {
  const timeout = request.timeoutMs ?? LIST_TIMEOUT_MS;
  const args = request.args ?? attachArgs(request.folder, request.exact);
  if (!args) throw noWindow();
  const child = spawn(request.command, args, {
    cwd: request.folder,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: request.env ? { ...process.env, ...request.env } : process.env,
  });
  const connection = new Connection(child);
  try {
    await connection.request(
      "initialize",
      { protocolVersion: 1, clientCapabilities: {} },
      timeout,
    );
    const listed = (await connection.request("session/list", {}, timeout)) as {
      sessions?: unknown;
    };
    const sessions = Array.isArray(listed?.sessions) ? listed.sessions : [];
    return sessions
      .map(sessionInfo)
      .filter((session): session is AcpSessionInfo => session !== null);
  } finally {
    connection.dispose();
  }
}

type RpcParams = Record<string, unknown>;

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

type Notification = (method: string, params: RpcParams) => void;

/**
 * Tool kinds that only read: allowed when a permission card asks for one.
 * ACP defines `read`, `search`, `fetch`, `think`; CodeBuddy and OpenCode may
 * report a read-only tool's own name instead (`Read`, `WebSearch`, `Grep`…).
 */
const READ_ONLY_TOOL_KINDS = new Set([
  "read",
  "search",
  "fetch",
  "think",
  "glob",
  "grep",
  "list",
  "ls",
  "webfetch",
  "websearch",
  "codesearch",
  "codebasesearch",
  "ragsearch",
  "viewimage",
  "todoread",
]);

/**
 * Tool kinds that write or edit workspace files: allowed the same way.
 * ACP defines `edit`; the CLIs may report their own tool names instead
 * (`Write`, `Edit`, `MultiEdit`, `apply_patch`…).
 */
const WRITE_TOOL_KINDS = new Set([
  "edit",
  "write",
  "multiedit",
  "notebookedit",
  "writefile",
  "editfile",
  "createfile",
  "applypatch",
  "patch",
]);

function toolKindName(kind: string): string {
  return kind
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

/** Whether a permission card asks for a tool Generate lets the agent use. */
function isAllowedToolKind(kind: string): boolean {
  const name = toolKindName(kind);
  return READ_ONLY_TOOL_KINDS.has(name) || WRITE_TOOL_KINDS.has(name);
}

function permissionOutcome(params: RpcParams, kind: string): unknown {
  const options = Array.isArray(params.options) ? params.options : [];
  const allow = isAllowedToolKind(kind)
    ? options.find((option) => {
        if (!option || typeof option !== "object") return false;
        const value = option as { kind?: unknown; optionId?: unknown };
        return (
          typeof value.optionId === "string" &&
          value.optionId !== "" &&
          typeof value.kind === "string" &&
          value.kind.toLowerCase() === "allow_once"
        );
      })
    : undefined;
  if (allow) {
    const optionId = (allow as { optionId: string }).optionId;
    return { outcome: { outcome: "selected", optionId } };
  }
  return { outcome: { outcome: "cancelled" } };
}

/**
 * ACP over the CLI's stdio: one JSON object per line, requests answered by
 * id, notifications by method.
 *
 * A request the *agent* sends (a permission card, a form) is answered here
 * too. A read or file write/edit tool is allowed per tool call, and only when
 * its permission card offers `allow_once` — a later write asks again and is
 * allowed again; everything else — terminal commands, deleting or moving
 * files, unknown kinds, and forms — is declined rather than left waiting.
 */
class Connection {
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<Notification>();
  /** Tool kinds announced by `tool_call` updates, by toolCallId. */
  private readonly toolCallKinds = new Map<string, string>();
  private readonly lines;
  private nextId = 1;
  private closed: Error | null = null;
  private stderr = "";

  constructor(private readonly child: ReturnType<typeof spawn>) {
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4_000);
    });
    // A CLI that is stopped from outside can exit while a write is still in
    // flight (an EPIPE on stdin, or a broken pipe on stdout). Those arrive as
    // stream errors, not throws: unhandled, they would take down the host
    // process instead of ending this turn with an error.
    const streamError = (err: Error) => this.fail(err);
    child.stdin?.on("error", streamError);
    child.stdout?.on("error", streamError);
    child.stderr?.on("error", streamError);
    child.on("error", (err) => this.fail(err instanceof Error ? err : new Error(String(err))));
    child.on("exit", (code, signal) => {
      const tail = this.stderr.trim();
      this.fail(
        new Error(
          tail ||
            `CodeBuddy's ACP process ended (${signal ?? `code ${code ?? "?"}`}) before it answered.`,
        ),
      );
    });
    this.lines = createInterface({ input: child.stdout! });
    this.lines.on("error", streamError);
    this.lines.on("line", (line) => this.receive(line));
  }

  request(
    method: string,
    params: RpcParams,
    timeoutMs = HANDSHAKE_TIMEOUT_MS,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CodeBuddy did not answer ${method} in time.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: RpcParams): void {
    if (this.closed) return;
    this.send({ jsonrpc: "2.0", method, params });
  }

  onNotification(listener: Notification): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.closed = this.closed ?? new Error("The connection was closed.");
    this.lines.close();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.closed);
    }
    this.pending.clear();
    this.listeners.clear();
    this.child.kill("SIGTERM");
  }

  private send(message: unknown): void {
    if (this.closed) return;
    try {
      const stdin = this.child.stdin;
      if (!stdin || stdin.destroyed || !stdin.writable) {
        this.fail(new Error("CodeBuddy's ACP process closed its input."));
        return;
      }
      stdin.write(`${JSON.stringify(message)}\n`);
    } catch (err) {
      this.fail(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private receive(line: string): void {
    const text = line.trim();
    if (!text) return;
    let message: {
      id?: unknown;
      method?: unknown;
      params?: unknown;
      result?: unknown;
      error?: { message?: unknown };
    };
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (typeof message.method === "string") {
      const params =
        message.params && typeof message.params === "object"
          ? (message.params as RpcParams)
          : {};
      if (message.id !== undefined && message.id !== null) {
        this.answer(message.id, message.method, params);
        return;
      }
      if (message.method === "session/update") this.rememberToolCall(params);
      for (const listener of this.listeners) listener(message.method, params);
      return;
    }
    const id = typeof message.id === "number" ? message.id : Number(message.id);
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (message.error) {
      const why =
        typeof message.error.message === "string"
          ? message.error.message
          : "the request failed";
      pending.reject(new Error(why));
      return;
    }
    pending.resolve(message.result);
  }

  private rememberToolCall(params: RpcParams): void {
    const update = params.update;
    if (!update || typeof update !== "object") return;
    const value = update as { sessionUpdate?: unknown; toolCallId?: unknown; kind?: unknown };
    if (value.sessionUpdate !== "tool_call" && value.sessionUpdate !== "tool_call_update")
      return;
    if (typeof value.toolCallId !== "string" || !value.toolCallId) return;
    const kind =
      typeof value.kind === "string" && value.kind.trim()
        ? value.kind
        : this.toolCallKinds.get(value.toolCallId);
    if (kind) this.toolCallKinds.set(value.toolCallId, kind);
  }

  private answer(id: unknown, method: string, params: RpcParams): void {
    // Read and file write/edit tool kinds are granted per tool call so an
    // agent can read a file the request names or write the files it asks
    // for; the card asks again on the next call and is allowed again. The
    // open diagram still belongs to the canvas: terminal commands, deleting
    // or moving files, unknown kinds and forms are declined.
    if (method === "session/request_permission") {
      const tool =
        params.toolCall && typeof params.toolCall === "object"
          ? (params.toolCall as { toolCallId?: unknown; kind?: unknown })
          : {};
      const callId = typeof tool.toolCallId === "string" ? tool.toolCallId : "";
      const kind =
        typeof tool.kind === "string" && tool.kind.trim()
          ? tool.kind
          : ((callId ? this.toolCallKinds.get(callId) : undefined) ?? "");
      this.send({ jsonrpc: "2.0", id, result: permissionOutcome(params, kind) });
      return;
    }
    if (method === "elicitation/create") {
      this.send({ jsonrpc: "2.0", id, result: { action: "cancel" } });
      return;
    }
    const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
    this.send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `unsupported client method ${method} (${sessionId})` },
    });
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = error;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.child.kill("SIGTERM");
  }
}

/**
 * Write the conversation Generate built as one ACP prompt.
 *
 * ACP's prompt is text, without roles, so the system message, any earlier
 * answers and the ask are laid out in the open.
 *
 * The answering contract is not repeated here: it belongs to the chat that
 * asks the question (`src/ai/explain.ts`), and saying it twice in different
 * words only gave the agent two versions to reconcile. What is added is the
 * one thing a borrowed agent needs and a plain model does not — it has tools
 * and a workspace, so it may read with them, and must not write: the canvas
 * owns the document.
 */
const TOOL_RULE =
  "You may use your tools — reading workspace files, searching, fetching links, and creating or editing files in the workspace — when the request needs them. The open diagram is the person's: do not change it, since only the person applies changes to it from the conversation's Apply button. Do not delete or move files, and do not run terminal commands: answer in this conversation, in words.";

export function promptOf(messages: ReadonlyArray<{ role: string; content: string }>): string {
  const parts: string[] = [TOOL_RULE];
  for (const message of messages) {
    if (message.role === "system") {
      // A cleared prompt is no system message at all; keep the tool rule alone.
      if (message.content.trim()) parts.push(message.content);
    } else if (message.role === "assistant") parts.push(`Example answer:\n${message.content}`);
    else parts.push(`Request:\n${message.content}`);
  }
  return parts.join("\n\n");
}

export interface AcpTurn {
  command: string;
  folder: string;
  prompt: string;
  signal?: AbortSignal;
  /** The running text, from empty up to what has arrived so far. */
  onText?: (text: string) => void;
  /** The conversation to open, chosen in the panel. */
  sessionId?: string;
  /** Start a fresh conversation instead of opening an existing one. */
  newSession?: boolean;
  /** Only attach to a window whose published cwd is exactly the folder. */
  exact?: boolean;
  /**
   * The model a conversation started by this turn uses (OpenCode's
   * `session/set_config_option`). Only applied to a new one: a conversation
   * opened by id keeps the model it already has.
   */
  model?: string;
  /** The conversation the turn ran in, once one is established. */
  onSession?: (sessionId: string) => void;
  /** Overridden by the tests, which run a fake CLI under the same node. */
  args?: string[];
  /** Extra environment for the CLI; the tests use it to script the fake. */
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

function aborted(): Error {
  const error = new Error("Generation cancelled");
  error.name = "AbortError";
  return error;
}

/**
 * One Generate turn, answered by the agent in the CodeBuddy window.
 *
 * The turn goes into the conversation the panel chose or starts a fresh one
 * when that is what the panel asked for. Without a choice nothing is started:
 * there is no fallback to an idle conversation or a new one.
 */
export async function acpGenerate(turn: AcpTurn): Promise<string> {
  if (turn.signal?.aborted) throw aborted();
  if (!turn.sessionId && !turn.newSession) {
    throw new Error("No conversation was chosen.");
  }
  const args = turn.args ?? attachArgs(turn.folder, turn.exact);
  if (!args) throw noWindow();
  const child = spawn(turn.command, args, {
    cwd: turn.folder,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: turn.env ? { ...process.env, ...turn.env } : process.env,
  });
  const connection = new Connection(child);
  let sessionId: string | null = null;
  let fresh = false;
  let settled = false;
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    connection.dispose();
  };
  const cancel = () => {
    // The host is quitting or the CodeBuddy window is gone: there is no
    // agent left to ask politely, so end the process as the window goes.
    if (turn.signal?.reason === "host-quit" || turn.signal?.reason === "folder-gone") {
      stop();
      return;
    }
    if (sessionId) connection.notify("session/cancel", { sessionId });
    setTimeout(stop, CANCEL_GRACE_MS).unref?.();
  };
  turn.signal?.addEventListener("abort", cancel, { once: true });
  try {
    await connection.request("initialize", {
      protocolVersion: 1,
      // No file or terminal proxy: the agent keeps its own tools, and the
      // canvas owns the document.
      clientCapabilities: {},
    });
    if (turn.sessionId) {
      // A conversation the person picked: open exactly that one. Failing is
      // said plainly instead of falling back to another thread, because the
      // fallback is what put answers in the wrong conversation before.
      try {
        await connection.request("session/load", {
          sessionId: turn.sessionId,
          cwd: resolved(turn.folder),
          mcpServers: [],
        });
        sessionId = turn.sessionId;
      } catch {
        throw new AcpGoneError(
          "session-gone",
          "That CodeBuddy conversation is gone; pick another one.",
        );
      }
    } else {
      const created = (await connection.request("session/new", {
        cwd: resolved(turn.folder),
        mcpServers: [],
      })) as { sessionId?: unknown };
      if (typeof created?.sessionId !== "string" || !created.sessionId) {
        throw new Error("CodeBuddy did not start a conversation.");
      }
      sessionId = created.sessionId;
      fresh = true;
    }
    const id = sessionId;
    if (fresh && turn.model) {
      await connection.request("session/set_config_option", {
        sessionId: id,
        configId: "model",
        value: turn.model,
      });
    }
    turn.onSession?.(id);
    let text = "";
    const off = connection.onNotification((method, params) => {
      if (method !== "session/update" || params.sessionId !== id) return;
      const update = params.update as
        { sessionUpdate?: unknown; content?: { type?: unknown; text?: unknown } } | undefined;
      if (update?.sessionUpdate !== "agent_message_chunk") return;
      if (update.content?.type !== "text" || typeof update.content.text !== "string") return;
      text += update.content.text;
      turn.onText?.(text);
    });
    timer = setTimeout(() => {
      timedOut = true;
      connection.notify("session/cancel", { sessionId: id });
      setTimeout(stop, CANCEL_GRACE_MS).unref?.();
    }, turn.timeoutMs ?? TURN_TIMEOUT_MS);
    timer.unref?.();
    let outcome: unknown;
    try {
      outcome = await connection.request(
        "session/prompt",
        { sessionId: id, prompt: [{ type: "text", text: turn.prompt }] },
        turn.timeoutMs ?? TURN_TIMEOUT_MS,
      );
    } finally {
      off();
    }
    if (turn.signal?.aborted) throw aborted();
    if ((outcome as { stopReason?: unknown } | null)?.stopReason === "cancelled") {
      throw new Error("The agent stopped this turn.");
    }
    return text;
  } catch (err) {
    if (turn.signal?.aborted) throw aborted();
    if (timedOut) throw new Error("CodeBuddy did not finish this turn in time.");
    throw err;
  } finally {
    turn.signal?.removeEventListener("abort", cancel);
    stop();
  }
}
