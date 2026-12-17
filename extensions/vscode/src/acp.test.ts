import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  AcpGoneError,
  acpGenerate,
  acpListSessions,
  acpAvailability,
  attachArgs,
  promptOf,
  sweepStale,
  SWEEP_INTERVAL_MS,
  type AcpTurn,
} from "./acp";

/**
 * The ACP client against a CLI that speaks the protocol, so what is asserted
 * is the conversation CodeBuddy would see: which conversation is opened, what
 * the prompt says, that a read or file write/edit permission card is allowed
 * per card, including repeated writes in one turn, and that a command,
 * delete/move or unknown one is declined rather than left waiting. The fake
 * is a real process — the transport, framing and shutdown are part of what
 * is being tested.
 */

const FAKE = String.raw`
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = (line) => {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, line + "\n");
};
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const sessions = JSON.parse(process.env.FAKE_SESSIONS || "[]");
const answer = process.env.FAKE_ANSWER || "";
let current = null;
let promptId = null;
let permissionLeft = Number(process.env.FAKE_PERMISSION_TIMES || "1");

function askPermission() {
  const toolCall = { toolCallId: "t1", title: "Read" };
  const inlineKind = process.env.FAKE_PERMISSION_KIND;
  if (inlineKind) toolCall.kind = inlineKind;
  send({
    jsonrpc: "2.0",
    id: 900,
    method: "session/request_permission",
    params: {
      sessionId: current,
      toolCall,
      options: [
        { optionId: "always", name: "Always", kind: "allow_always" },
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    },
  });
}

function finish() {
  if (!current) return;
  const cut = Math.min(4, answer.length);
  for (const piece of [answer.slice(0, cut), answer.slice(cut)]) {
    if (!piece) continue;
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: current,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: piece },
        },
      },
    });
  }
  send({
    jsonrpc: "2.0",
    id: promptId,
    result: { stopReason: process.env.FAKE_STOP_REASON || "end_turn" },
  });
  promptId = null;
}

createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
    return;
  }
  if (msg.method === "session/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessions } });
    return;
  }
  if (msg.method === "session/load") {
    log("load " + msg.params.sessionId);
    if (process.env.FAKE_LOAD_ERROR === "1") {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "no such session" } });
      return;
    }
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId } });
    return;
  }
  if (msg.method === "session/new") {
    log("new");
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fresh" } });
    return;
  }
  if (msg.method === "session/prompt") {
    current = msg.params.sessionId;
    promptId = msg.id;
    log("prompt " + current);
    if (process.env.FAKE_EXIT_ON_PROMPT === "1") process.exit(1);
    if (process.env.FAKE_PERMISSION === "1") {
      const updateKind = process.env.FAKE_TOOL_UPDATE_KIND;
      if (updateKind) {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: current,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "t1",
              title: "Read",
              kind: updateKind,
            },
          },
        });
      }
      askPermission();
      return;
    }
    finish();
    return;
  }
  if (msg.id === 900) {
    log("permission " + JSON.stringify(msg.result || msg.error));
    permissionLeft -= 1;
    if (permissionLeft > 0) askPermission();
    else finish();
  }
});
`;

const directory = mkdtempSync(path.join(tmpdir(), "acp-test-"));
const fake = path.join(directory, "fake-cli.mjs");
writeFileSync(fake, FAKE);

let seq = 0;

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

async function turn(env: Record<string, string>, extra: Partial<AcpTurn> = {}) {
  const log = path.join(directory, `log-${++seq}.txt`);
  const chunks: string[] = [];
  const text = await acpGenerate({
    command: process.execPath,
    args: [fake],
    folder: directory,
    prompt: "add a retry after payment fails",
    env: { ...env, FAKE_LOG: log },
    onText: (running) => chunks.push(running),
    ...extra,
  });
  return { text, chunks, log: readFileSync(log, "utf8") };
}

describe("acpGenerate", () => {
  it("refuses a turn with no conversation chosen and starts no process", async () => {
    const log = path.join(directory, `log-${++seq}.txt`);
    await expect(
      acpGenerate({
        command: process.execPath,
        args: [fake],
        folder: directory,
        prompt: "add a retry after payment fails",
        env: { FAKE_LOG: log },
      }),
    ).rejects.toThrow("No conversation was chosen.");
    expect(existsSync(log)).toBe(false);
  });

  it("fails the turn promptly when the CLI is stopped mid-turn", async () => {
    const started = Date.now();
    await expect(
      turn({ FAKE_EXIT_ON_PROMPT: "1" }, { newSession: true, timeoutMs: 60_000 }),
    ).rejects.toThrow(/ACP process ended|closed its input/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("does not report a turn the agent stopped as finished", async () => {
    await expect(
      turn({ FAKE_ANSWER: "half", FAKE_STOP_REASON: "cancelled" }, { newSession: true }),
    ).rejects.toThrow("The agent stopped this turn.");
  });

  it("declines a permission card without a read-only kind instead of hanging on it", async () => {
    const { text, log } = await turn(
      {
        FAKE_ANSWER: "flowchart LR\n  a --> b",
        FAKE_PERMISSION: "1",
        FAKE_SESSIONS: "[]",
      },
      { newSession: true },
    );
    expect(text).toBe("flowchart LR\n  a --> b");
    expect(log).toContain('permission {"outcome":{"outcome":"cancelled"}}');
  });

  it("allows a read-only permission card once, even when its kind is capitalised", async () => {
    const { text, log } = await turn(
      {
        FAKE_ANSWER: "flowchart LR\n  a --> b",
        FAKE_PERMISSION: "1",
        FAKE_PERMISSION_KIND: "Read",
        FAKE_SESSIONS: "[]",
      },
      { newSession: true },
    );
    expect(text).toBe("flowchart LR\n  a --> b");
    // allow_once is picked even when allow_always is offered first.
    expect(log).toContain('permission {"outcome":{"outcome":"selected","optionId":"allow"}}');
  });

  it("judges a permission card by the tool_call update when the card names only the id", async () => {
    const { log } = await turn(
      {
        FAKE_ANSWER: "x",
        FAKE_PERMISSION: "1",
        FAKE_TOOL_UPDATE_KIND: "Read",
        FAKE_SESSIONS: "[]",
      },
      { newSession: true },
    );
    expect(log).toContain('permission {"outcome":{"outcome":"selected","optionId":"allow"}}');
  });

  it("declines command, delete/move and unknown permission cards", async () => {
    for (const kind of ["Execute", "Bash", "Delete", "Move", "other"]) {
      const { log } = await turn(
        {
          FAKE_ANSWER: "x",
          FAKE_PERMISSION: "1",
          FAKE_PERMISSION_KIND: kind,
          FAKE_SESSIONS: "[]",
        },
        { newSession: true },
      );
      expect(log).toContain('permission {"outcome":{"outcome":"cancelled"}}');
    }
  });

  it("allows read-only search and fetch tool names as permission kinds", async () => {
    for (const kind of ["WebSearch", "WebFetch", "Grep", "fetch"]) {
      const { log } = await turn(
        {
          FAKE_ANSWER: "x",
          FAKE_PERMISSION: "1",
          FAKE_PERMISSION_KIND: kind,
          FAKE_SESSIONS: "[]",
        },
        { newSession: true },
      );
      expect(log).toContain('permission {"outcome":{"outcome":"selected","optionId":"allow"}}');
    }
  });

  it("allows file write and edit permission cards on every call", async () => {
    for (const kind of [
      "Edit",
      "Write",
      "MultiEdit",
      "NotebookEdit",
      "write_file",
      "apply_patch",
    ]) {
      const { log } = await turn(
        {
          FAKE_ANSWER: "x",
          FAKE_PERMISSION: "1",
          FAKE_PERMISSION_KIND: kind,
          FAKE_SESSIONS: "[]",
        },
        { newSession: true },
      );
      // allow_once is picked even when allow_always is offered first.
      expect(log).toContain('permission {"outcome":{"outcome":"selected","optionId":"allow"}}');
    }
  });

  it("judges a file write permission card by the tool_call update too", async () => {
    const { log } = await turn(
      {
        FAKE_ANSWER: "x",
        FAKE_PERMISSION: "1",
        FAKE_TOOL_UPDATE_KIND: "Edit",
        FAKE_SESSIONS: "[]",
      },
      { newSession: true },
    );
    expect(log).toContain('permission {"outcome":{"outcome":"selected","optionId":"allow"}}');
  });

  it("allows every write permission card in a turn, not just the first", async () => {
    const { text, log } = await turn(
      {
        FAKE_ANSWER: "done",
        FAKE_PERMISSION: "1",
        FAKE_PERMISSION_KIND: "Write",
        FAKE_PERMISSION_TIMES: "3",
        FAKE_SESSIONS: "[]",
      },
      { newSession: true },
    );
    expect(text).toBe("done");
    const allowed = log.match(
      /permission \{"outcome":\{"outcome":"selected","optionId":"allow"\}\}/g,
    );
    expect(allowed).toHaveLength(3);
  });
});

describe("acpListSessions", () => {
  it("lists what a window reports, dropping entries that are not conversations", async () => {
    const sessions = await acpListSessions({
      command: process.execPath,
      args: [fake],
      folder: directory,
      env: {
        FAKE_SESSIONS: JSON.stringify([
          { sessionId: "one", title: "first", updatedAt: "2026-01-01T00:00:00.000Z" },
          { sessionId: "busy", title: "second", running: true },
          { sessionId: "" },
          "not a session",
        ]),
      },
    });
    expect(sessions).toEqual([
      {
        sessionId: "one",
        title: "first",
        updatedAt: "2026-01-01T00:00:00.000Z",
        running: false,
      },
      { sessionId: "busy", title: "second", updatedAt: undefined, running: true },
    ]);
  });
});

describe("a conversation chosen in the panel", () => {
  it("opens exactly the one chosen", async () => {
    const { log } = await turn(
      {
        FAKE_ANSWER: "flowchart TD\n  a --> b",
        FAKE_SESSIONS: JSON.stringify([
          { sessionId: "newer", updatedAt: "2026-01-03T00:00:00.000Z" },
          { sessionId: "chosen", updatedAt: "2026-01-01T00:00:00.000Z" },
        ]),
      },
      { sessionId: "chosen" },
    );
    expect(log.split("\n")[0]).toBe("load chosen");
    expect(log).toContain("prompt chosen");
  });

  it("starts a fresh conversation when that is what the panel asked for", async () => {
    const { log } = await turn({ FAKE_ANSWER: "x", FAKE_SESSIONS: "[]" }, { newSession: true });
    expect(log).not.toContain("load");
    expect(log).toContain("prompt fresh");
  });

  it("reports the conversation it ran in", async () => {
    let used: string | null = null;
    await turn(
      { FAKE_ANSWER: "x", FAKE_SESSIONS: "[]" },
      {
        newSession: true,
        onSession: (id) => {
          used = id;
        },
      },
    );
    expect(used).toBe("fresh");
  });

  it("says the conversation is gone instead of joining another one", async () => {
    await expect(
      turn(
        { FAKE_ANSWER: "x", FAKE_SESSIONS: "[]", FAKE_LOAD_ERROR: "1" },
        { sessionId: "gone" },
      ),
    ).rejects.toBeInstanceOf(AcpGoneError);
  });
});

describe("promptOf", () => {
  it("adds only what a borrowed agent needs, and lays the chat out in the open", () => {
    const text = promptOf([
      { role: "system", content: "You read Mermaid diagrams." },
      { role: "user", content: "why does this loop?" },
    ]);
    // Tools are the agent's own; it may read and write files with them, but
    // the open diagram is only changed by the person's Apply button.
    expect(text.startsWith("You may use your tools")).toBe(true);
    expect(text).toContain("creating or editing files in the workspace");
    expect(text).toContain("only the person applies changes to it");
    expect(text).toContain("do not run terminal commands");
    expect(text).toContain("You read Mermaid diagrams.");
    expect(text).toContain("Request:\nwhy does this loop?");
    // The answering contract belongs to the chat and is said there once.
    // Repeating it here in other words gave the agent two rules to reconcile.
    expect(text).not.toContain("Answer in prose");
    expect(text).not.toContain("Mermaid code only");
  });

  it("leaves only the tool rule when the system prompt is empty", () => {
    const text = promptOf([
      { role: "system", content: "" },
      { role: "user", content: "what is a subgraph?" },
    ]);
    expect(text).toBe(
      "You may use your tools — reading workspace files, searching, fetching links, and creating or editing files in the workspace — when the request needs them. The open diagram is the person's: do not change it, since only the person applies changes to it from the conversation's Apply button. Do not delete or move files, and do not run terminal commands: answer in this conversation, in words.\n\nRequest:\nwhat is a subgraph?",
    );
  });

  it("puts the worked example between the instructions and the ask", () => {
    const text = promptOf([
      { role: "system", content: "You draft Mermaid diagrams." },
      { role: "user", content: "the open document is a flowchart" },
      { role: "assistant", content: "flowchart TD\n  a --> b" },
      { role: "user", content: "add a retry" },
    ]);
    expect(text).toContain("You draft Mermaid diagrams.");
    expect(text).toContain("Example answer:\nflowchart TD");
    expect(text).toContain("Request:\nadd a retry");
    expect(text.indexOf("You draft")).toBeLessThan(text.indexOf("Example answer"));
  });
});

describe("which CodeBuddy window answers", () => {
  // `~/.codebuddy` is read through the user's home, so the test moves home to
  // a folder of its own rather than depending on what is installed. Windows
  // reads USERPROFILE, POSIX reads HOME; both are set so the same test runs on
  // either.
  const home = mkdtempSync(path.join(tmpdir(), "acp-home-"));
  const endpoints = path.join(home, ".codebuddy", "ide-acp");
  mkdirSync(endpoints, { recursive: true });
  const alpha = path.join(home, "alpha");
  const deep = path.join(alpha, "deep");
  const beta = path.join(home, "beta");
  mkdirSync(deep, { recursive: true });
  mkdirSync(beta, { recursive: true });
  const saved = { home: process.env.HOME, profile: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;

  const publish = (name: string, cwd: string, updatedAt: number) =>
    writeFileSync(
      path.join(endpoints, `${name}.json`),
      JSON.stringify({ socket: "/tmp/s.sock", token: "t", cwd, pid: process.pid, updatedAt }),
    );
  const clear = () => {
    for (const name of readdirSync(endpoints)) {
      if (name.endsWith(".json")) rmSync(path.join(endpoints, name), { force: true });
    }
  };

  afterAll(() => {
    if (saved.home === undefined) delete process.env.HOME;
    else process.env.HOME = saved.home;
    if (saved.profile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = saved.profile;
    rmSync(home, { recursive: true, force: true });
  });

  it("names the window that covers this folder by the window's own cwd", () => {
    clear();
    publish("a", alpha, 1);
    publish("b", beta, 2);
    expect(acpAvailability(deep, process.execPath)).toEqual({ available: true, detail: "" });
    // A window with the parent folder open covers `deep`, but the CLI only
    // matches the window's exact cwd: naming `deep` would launch a new window.
    expect(attachArgs(deep)).toEqual(["--acp", alpha]);
    expect(acpAvailability(beta, process.execPath)).toEqual({ available: true, detail: "" });
    expect(attachArgs(beta)).toEqual(["--acp", beta]);
    // Exact matching refuses a parent window: in CodeBuddy itself only the
    // window opened on the project itself may answer.
    expect(attachArgs(deep, true)).toBeNull();
    expect(attachArgs(alpha, true)).toEqual(["--acp", alpha]);
  });

  it("reports no-window when no live window has this folder, and attaches to nothing", () => {
    clear();
    publish("a", alpha, 1);
    publish("b", beta, 2);
    const elsewhere = path.join(home, "elsewhere");
    // A live window exists, but none has `elsewhere` open. Attaching to the
    // most recently used one would make the CLI open a window the person did
    // not ask for, so the engine is unavailable and nothing is spawned.
    expect(acpAvailability(elsewhere, process.execPath)).toEqual({
      available: false,
      detail: "no-window",
    });
    expect(attachArgs(elsewhere)).toBeNull();
  });

  it("is unavailable and never spawns the CLI when no CodeBuddy window is running", async () => {
    clear();
    const elsewhere = path.join(home, "elsewhere");
    expect(acpAvailability(elsewhere, process.execPath)).toEqual({
      available: false,
      detail: "no-window",
    });
    // With no live endpoint the CLI would launch a new CodeBuddy IDE window
    // instead of attaching, so no arguments are returned and nothing spawns.
    expect(attachArgs(elsewhere)).toBeNull();
    await expect(
      acpGenerate({
        command: path.join(home, "not-a-real-cli"),
        folder: elsewhere,
        prompt: "hello",
        newSession: true,
      }),
    ).rejects.toMatchObject({ name: "AcpGoneError", reason: "folder-gone" });
    await expect(
      acpListSessions({
        command: path.join(home, "not-a-real-cli"),
        folder: elsewhere,
      }),
    ).rejects.toMatchObject({ name: "AcpGoneError", reason: "folder-gone" });
  });
});

describe("sweepStale", () => {
  // A pid nobody is likely to run: kill(0) on it is an ESRCH, not a race.
  const deadPid = 2_147_483_000;
  const sweepDir = path.join(tmpdir(), "acp-sweep-");
  const dir = mkdtempSync(sweepDir);
  const names = (d: string) => readdirSync(d).filter((n) => n.endsWith(".json"));

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("deletes only the files whose pid is dead, and nothing it would not dare", () => {
    const d = path.join(dir, "one");
    mkdirSync(d);
    const files: Record<string, string> = {
      "dead.json": JSON.stringify({
        socket: "/s",
        token: "t",
        cwd: "",
        pid: deadPid,
        updatedAt: 1,
      }),
      "live.json": JSON.stringify({
        socket: "/s",
        token: "t",
        cwd: "",
        pid: process.pid,
        updatedAt: 1,
      }),
      "broken.json": "{ not json",
      "no-pid.json": JSON.stringify({ socket: "/s", token: "t", cwd: "" }),
      "other.txt": "not an endpoint",
    };
    for (const [name, body] of Object.entries(files)) writeFileSync(path.join(d, name), body);

    // Far in the future, so the throttle can be in no state that would skip.
    expect(sweepStale(d, names(d), Date.now() + SWEEP_INTERVAL_MS * 2)).toBe(1);
    expect(names(d)).toEqual(["broken.json", "live.json", "no-pid.json"]);
  });

  it("sweeps at most once per interval, and the directory is clean after", () => {
    const d = path.join(dir, "two");
    mkdirSync(d);
    writeFileSync(
      path.join(d, "dead.json"),
      JSON.stringify({ socket: "/s", token: "t", cwd: "", pid: deadPid, updatedAt: 1 }),
    );
    const t0 = Date.now() + SWEEP_INTERVAL_MS * 4;
    expect(sweepStale(d, names(d), t0)).toBe(1);
    writeFileSync(
      path.join(d, "dead2.json"),
      JSON.stringify({ socket: "/s", token: "t", cwd: "", pid: deadPid, updatedAt: 1 }),
    );
    // Inside the throttle window: nothing is touched.
    expect(sweepStale(d, names(d), t0 + SWEEP_INTERVAL_MS - 1)).toBe(0);
    expect(names(d)).toEqual(["dead2.json"]);
    // Past the window: it is swept.
    expect(sweepStale(d, names(d), t0 + SWEEP_INTERVAL_MS)).toBe(1);
    expect(names(d)).toEqual([]);
  });
});
