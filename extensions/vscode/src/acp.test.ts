import {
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
  idleSession,
  promptOf,
  type AcpTurn,
} from "./acp";

/**
 * The ACP client against a CLI that speaks the protocol, so what is asserted
 * is the conversation CodeBuddy would see: which conversation is opened, what
 * the prompt says, and that a permission card is declined rather than left
 * waiting. The fake is a real process — the transport, framing and shutdown
 * are part of what is being tested.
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
  send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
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
    if (process.env.FAKE_PERMISSION === "1") {
      send({
        jsonrpc: "2.0",
        id: 900,
        method: "session/request_permission",
        params: {
          sessionId: current,
          toolCall: { toolCallId: "t1", title: "Edit the file" },
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        },
      });
      return;
    }
    finish();
    return;
  }
  if (msg.id === 900) {
    log("permission " + JSON.stringify(msg.result || msg.error));
    finish();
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
  it("opens the newest idle conversation and streams the answer", async () => {
    const answer = "flowchart TD\n  a --> b";
    const { text, chunks, log } = await turn({
      FAKE_ANSWER: answer,
      FAKE_SESSIONS: JSON.stringify([
        { sessionId: "busy", running: true, updatedAt: "2026-01-03T00:00:00.000Z" },
        { sessionId: "old", updatedAt: "2026-01-01T00:00:00.000Z" },
        { sessionId: "new", updatedAt: "2026-01-02T00:00:00.000Z" },
      ]),
    });
    expect(text).toBe(answer);
    expect(chunks[chunks.length - 1]).toBe(answer);
    expect(chunks.length).toBeGreaterThan(1);
    expect(log.split("\n")[0]).toBe("load new");
    expect(log).toContain("prompt new");
  });

  it("starts a conversation when every one of them is running", async () => {
    const { log } = await turn({
      FAKE_ANSWER: "flowchart TD\n  x --> y",
      FAKE_SESSIONS: JSON.stringify([
        { sessionId: "busy", running: true, updatedAt: "2026-01-03T00:00:00.000Z" },
      ]),
    });
    expect(log).toContain("new");
    expect(log).toContain("prompt fresh");
  });

  it("declines a permission card instead of hanging on it", async () => {
    const { text, log } = await turn({
      FAKE_ANSWER: "flowchart LR\n  a --> b",
      FAKE_PERMISSION: "1",
      FAKE_SESSIONS: "[]",
    });
    expect(text).toBe("flowchart LR\n  a --> b");
    expect(log).toContain('permission {"outcome":{"outcome":"cancelled"}}');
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
  it("opens exactly that one, not the newest idle one", async () => {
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

describe("idleSession", () => {
  it("prefers the newest one that is not in the middle of a turn", () => {
    expect(
      idleSession([
        { sessionId: "a", updatedAt: "2026-01-01T00:00:00.000Z" },
        { sessionId: "b", updatedAt: "2026-01-02T00:00:00.000Z", running: true },
        { sessionId: "c", updatedAt: "not a date" },
      ])?.sessionId,
    ).toBe("a");
  });

  it("has nothing to attach to when all are running", () => {
    expect(idleSession([{ sessionId: "a", running: true }])).toBeNull();
  });
});

describe("promptOf", () => {
  it("adds only what a borrowed agent needs, and lays the chat out in the open", () => {
    const text = promptOf([
      { role: "system", content: "You read Mermaid diagrams." },
      { role: "user", content: "why does this loop?" },
    ]);
    // Tools are the agent's own; this turn is about the canvas, not the files.
    expect(text.startsWith("Do not call tools")).toBe(true);
    expect(text).toContain("You read Mermaid diagrams.");
    expect(text).toContain("Request:\nwhy does this loop?");
    // The answering contract belongs to the chat and is said there once.
    // Repeating it here in other words gave the agent two rules to reconcile.
    expect(text).not.toContain("Answer in prose");
    expect(text).not.toContain("Mermaid code only");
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
  });

  it("falls back to the most recently used window when none covers it", () => {
    clear();
    publish("a", alpha, 1);
    publish("b", beta, 2);
    const elsewhere = path.join(home, "elsewhere");
    expect(acpAvailability(elsewhere, process.execPath)).toEqual({
      available: true,
      detail: "other-window",
    });
    // No folder on the command line is what makes the CLI pick that window,
    // and with a live window to pick it attaches instead of launching one.
    expect(attachArgs(elsewhere)).toEqual(["--acp"]);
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
