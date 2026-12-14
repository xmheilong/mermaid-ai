/**
 * Generate answered by OpenCode.
 *
 * OpenCode's CLI speaks ACP as well (`opencode acp`), so the conversation is
 * carried by the same client CodeBuddy uses (`acp.ts`): initialize,
 * `session/list`, a `session/load` or `session/new`, the prompt, then the
 * answer's chunks. What differs is that there is no window to find.
 *
 * OpenCode keeps every conversation in one store, each with the folder it was
 * started in. The picker groups them by that folder, and a turn without a
 * choice joins the newest conversation of this folder. The list has no idle
 * flag, so it cannot mark a conversation that is busy elsewhere; a turn sent
 * to one waits its turn rather than being refused.
 */
import { readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";
import { acpGenerate, acpListSessions, isExecutable, onPath, type AcpSessionInfo } from "./acp";

/** One project of OpenCode's global conversation store. */
export interface OpencodeProject {
  folder: string;
  name: string;
  sessions: AcpSessionInfo[];
}

const BUNDLED = [
  "/opt/OpenCode/resources/opencode-cli",
  "/Applications/OpenCode.app/Contents/Resources/opencode-cli",
];

/** The desktop app's bundled CLI, newest version first. */
function bundledCopies(): string[] {
  const roots = [
    path.join(homedir(), ".config", "ai.opencode.desktop", "cli"),
    path.join(
      process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"),
      "Programs",
      "opencode",
    ),
  ];
  const out: string[] = [];
  for (const root of roots) {
    let versions: string[];
    try {
      versions = readdirSync(root);
    } catch {
      continue;
    }
    versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      out.push(path.join(root, version, "opencode-cli"));
    }
  }
  return out;
}

/**
 * The OpenCode CLI to speak ACP to.
 *
 * The setting wins; then the `opencode` on PATH; then the CLI the desktop app
 * ships beside itself, which is where a Linux install keeps it. The app is
 * launched from a snapshot with no shell PATH, so the bundled copy is the
 * usual answer rather than an edge case.
 */
export function findOpencode(explicit?: string): string | null {
  if (explicit?.trim()) return onPath(explicit.trim());
  const found = onPath("opencode");
  if (found) return found;
  for (const candidate of [...BUNDLED, ...bundledCopies()]) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function opencodeAvailability(command: string | null): {
  available: boolean;
  detail: string;
} {
  return command ? { available: true, detail: "" } : { available: false, detail: "no-cli" };
}

/** The conversations of every project, newest project first. */
export function groupByFolder(
  sessions: readonly AcpSessionInfo[],
  fallback: string,
): OpencodeProject[] {
  const groups = new Map<string, AcpSessionInfo[]>();
  for (const session of sessions) {
    const folder = session.cwd ?? fallback;
    const list = groups.get(folder);
    if (list) list.push(session);
    else groups.set(folder, [session]);
  }
  const projects = [...groups].map(([folder, list]) => ({
    folder,
    name: path.basename(folder) || folder,
    sessions: list.sort((a, b) => updated(b) - updated(a)),
  }));
  projects.sort(
    (a, b) =>
      updated(b.sessions[0] ?? { updatedAt: undefined }) -
      updated(a.sessions[0] ?? { updatedAt: undefined }),
  );
  return projects;
}

function updated(session: { updatedAt?: string }): number {
  const at = session.updatedAt ? Date.parse(session.updatedAt) : 0;
  return Number.isNaN(at) ? 0 : at;
}

function resolved(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

export interface OpencodeTurn {
  command: string;
  folder: string;
  prompt: string;
  signal?: AbortSignal;
  sessionId?: string;
  newSession?: boolean;
  /** The model a conversation started here uses, when one is configured. */
  model?: string;
  onSession?: (sessionId: string) => void;
  onText?: (text: string) => void;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Overridden by the tests, which run a fake CLI under the same node. */
  args?: string[];
}

/**
 * One turn in OpenCode's store, through its ACP server.
 *
 * A conversation chosen in the panel is opened by id; a fresh one is started
 * in the document's folder; otherwise the newest conversation of that folder
 * continues, the same one the app would show first. `opencode acp` starts its
 * own short-lived server over the same store, so nothing of the app's running
 * task is touched unless its conversation is the one chosen.
 */
export function opencodeGenerate(turn: OpencodeTurn): Promise<string> {
  const folder = resolved(turn.folder);
  return acpGenerate({
    ...turn,
    args: turn.args ?? ["acp"],
    pick: (sessions) => {
      const same = sessions.filter(
        (session) => !session.cwd || resolved(session.cwd) === folder,
      );
      same.sort((a, b) => updated(b) - updated(a));
      return same[0] ?? null;
    },
  });
}

/** Every conversation OpenCode knows, one process and one `session/list`. */
export async function opencodeListSessions(request: {
  command: string;
  folder: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  args?: string[];
}): Promise<AcpSessionInfo[]> {
  return acpListSessions({
    command: request.command,
    folder: request.folder,
    args: request.args ?? ["acp"],
    env: request.env,
    timeoutMs: request.timeoutMs,
  });
}
