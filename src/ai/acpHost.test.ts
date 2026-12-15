import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { AcpHost, type AcpChoiceStore } from "./acpHost";

/**
 * The shared ACP host both the desktop shell and the VS Code extension carry:
 * which conversation a turn goes to, that a choice is remembered per document
 * and engine, and that a vanished project is reported rather than sent
 * somewhere else.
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
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId } });
    return;
  }
  if (msg.method === "session/new") {
    log("new");
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fresh" } });
    return;
  }
  if (msg.method === "session/set_config_option") {
    log("model " + msg.params.value);
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/prompt") {
    log("prompt " + msg.params.sessionId);
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: answer },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`;

const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "acp-host-test-")));
// OpenCode is launched as `node acp` inside the project folder, which works
// on every platform; CodeBuddy's `--acp` cannot reach a shebang-free node run,
// so that one uses an executable script where the platform honours shebangs.
// Node executes a file named `acp` in the cwd for `node acp`.
writeFileSync(path.join(directory, "acp"), FAKE);
const fake = path.join(directory, "fake-cli.mjs");
writeFileSync(fake, `#!${process.execPath}\n${FAKE}`);
chmodSync(fake, 0o755);
const savedEnv = { ...process.env };

let seq = 0;

afterEach(() => {
  for (const key of ["FAKE_LOG", "FAKE_SESSIONS", "FAKE_ANSWER"]) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

afterAll(() => {
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Windows can hold the fake CLI open for a moment; the temp directory is disposable.
  }
});

interface TestStore extends AcpChoiceStore {
  data: Map<string, unknown>;
}

/** Runs against a temporary home, so ~/.codebuddy/ide-acp is the test's own. */
async function withHome<T>(home: string, run: () => Promise<T>): Promise<T> {
  const saved = { home: process.env.HOME, profile: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    return await run();
  } finally {
    if (saved.home === undefined) delete process.env.HOME;
    else process.env.HOME = saved.home;
    if (saved.profile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = saved.profile;
  }
}

/** A temporary home with one live endpoint published for `cwd`. */
function homeWithWindow(cwd: string): string {
  const home = mkdtempSync(path.join(tmpdir(), "acp-host-home-"));
  const endpoints = path.join(home, ".codebuddy", "ide-acp");
  mkdirSync(endpoints, { recursive: true });
  writeFileSync(
    path.join(endpoints, "window.json"),
    JSON.stringify({
      socket: "/tmp/acp-host-test.sock",
      token: "test",
      cwd,
      pid: process.pid,
      updatedAt: Date.now(),
    }),
  );
  return home;
}

function memoryStore(): TestStore {
  const data = new Map<string, unknown>();
  return {
    data,
    get: (key) => data.get(key),
    set: (key, value) => {
      if (value === undefined) data.delete(key);
      else data.set(key, value);
    },
  };
}

function host(overrides: { folder?: string; document?: string; store?: TestStore } = {}) {
  const store = overrides.store ?? memoryStore();
  const folder = overrides.folder ?? directory;
  const created = new AcpHost({
    folder: () => folder,
    document: () => overrides.document ?? "file:///tmp/diagram.mmd",
    store,
    command: (engine) => (engine === "opencode" ? process.execPath : fake),
  });
  return { acp: created, store };
}

describe("AcpHost", () => {
  it("reports a CLI as found and names the OpenCode model a new conversation uses", async () => {
    process.env.FAKE_LOG = path.join(directory, `log-${++seq}.txt`);
    process.env.FAKE_SESSIONS = "[]";
    process.env.FAKE_ANSWER = "flowchart TD\n  a --> b";
    const store = memoryStore();
    const acp = new AcpHost({
      folder: () => directory,
      document: () => "doc-new",
      store,
      command: () => process.execPath,
      opencodeModel: () => "agnes/agnes-3.0-flash",
    });

    expect(await acp.status("opencode")).toEqual({ available: true, detail: "" });
    await acp.choose("opencode", "new");
    const events: unknown[] = [];
    await acp.chat("opencode", "r1", [{ role: "user", content: "add a step" }], (event) =>
      events.push(event),
    );

    expect(events).toEqual([
      { type: "ai:chunk", requestId: "r1", text: "flowchart TD\n  a --> b" },
      { type: "ai:done", requestId: "r1", text: "flowchart TD\n  a --> b" },
    ]);
    const log = readFileSync(process.env.FAKE_LOG, "utf8");
    expect(log).toContain("model agnes/agnes-3.0-flash");
    expect(log).toContain("prompt fresh");
    expect(store.data.get("mermaid-ai.acpChoice:opencode:doc-new")).toEqual({
      folder: directory,
      mode: "session",
      sessionId: "fresh",
    });
  });

  it("groups OpenCode conversations by folder and remembers the chosen one", async () => {
    const other = path.join(directory, "other-project");
    process.env.FAKE_SESSIONS = JSON.stringify([
      {
        sessionId: "one",
        title: "first",
        cwd: directory,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      { sessionId: "two", title: "second", cwd: other, updatedAt: "2026-01-02T00:00:00.000Z" },
      { sessionId: "three", title: "third", cwd: directory, running: true },
    ]);
    const { acp, store } = host({ document: "doc-list" });

    const listed = await acp.sessions("opencode");
    expect(listed.choice).toBeNull();
    expect(listed.projects.map((p) => p.folder)).toEqual([other, directory]);
    expect(listed.projects[1].sessions.map((s) => s.sessionId)).toEqual(["one", "three"]);

    await acp.choose("opencode", { folder: directory, sessionId: "one" });
    expect(store.data.get("mermaid-ai.acpChoice:opencode:doc-list")).toEqual({
      folder: directory,
      mode: "session",
      sessionId: "one",
    });

    const after = await acp.sessions("opencode");
    expect(after.choice).toEqual({ folder: directory, sessionId: "one" });

    await acp.choose("opencode", "auto");
    expect((await acp.sessions("opencode")).choice).toBeNull();
  });

  it("refuses a chosen conversation whose project folder is gone", async () => {
    const gone = mkdtempSync(path.join(tmpdir(), "acp-gone-"));
    const { acp } = host({ document: "doc-gone" });
    await acp.choose("opencode", { folder: gone, sessionId: "one" });
    rmSync(gone, { recursive: true, force: true });

    const events: unknown[] = [];
    await acp.chat("opencode", "r2", [{ role: "user", content: "hi" }], (e) => events.push(e));
    expect(events).toEqual([
      { type: "ai:error", requestId: "r2", reason: "folder-gone", detail: "" },
    ]);
  });

  it("keeps one conversation choice per active document bucket", async () => {
    const { acp, store } = host({ document: "host-document" });
    await acp.choose("opencode", { folder: directory, sessionId: "one" }, "doc:other");
    expect(store.data.get("mermaid-ai.acpChoice:opencode:doc:other")).toEqual({
      folder: directory,
      mode: "session",
      sessionId: "one",
    });
    expect(store.data.has("mermaid-ai.acpChoice:opencode:host-document")).toBe(false);

    await acp.choose("opencode", { folder: directory, sessionId: "two" }, "doc:other");
    expect(store.data.get("mermaid-ai.acpChoice:opencode:doc:other")).toMatchObject({
      sessionId: "two",
    });
    await acp.choose("opencode", "auto", "doc:other");
    expect(store.data.has("mermaid-ai.acpChoice:opencode:doc:other")).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "answers through CodeBuddy's CLI in the newest window when none covers this folder",
    async () => {
      process.env.FAKE_SESSIONS = "[]";
      process.env.FAKE_ANSWER = "flowchart LR\n  x --> y";
      const another = path.join(directory, "another-project");
      const home = homeWithWindow(another);
      try {
        await withHome(home, async () => {
          const { acp } = host({ document: "doc-codebuddy" });
          const events: unknown[] = [];
          await acp.chat("codebuddy", "r3", [{ role: "user", content: "add a node" }], (e) =>
            events.push(e),
          );
          expect(events).toEqual([
            { type: "ai:chunk", requestId: "r3", text: "flowchart LR\n  x --> y" },
            { type: "ai:done", requestId: "r3", text: "flowchart LR\n  x --> y" },
          ]);
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses to spawn CodeBuddy's CLI when no window is running",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-host-home-"));
      const log = path.join(directory, `log-${++seq}.txt`);
      process.env.FAKE_LOG = log;
      process.env.FAKE_SESSIONS = "[]";
      process.env.FAKE_ANSWER = "should not be reached";
      try {
        await withHome(home, async () => {
          const { acp } = host({ document: "doc-codebuddy-none" });
          const events: unknown[] = [];
          await acp.chat("codebuddy", "r4", [{ role: "user", content: "hi" }], (e) =>
            events.push(e),
          );
          expect(events).toEqual([
            { type: "ai:error", requestId: "r4", reason: "folder-gone", detail: "" },
          ]);
        });
        // Spawning with no window would make the CLI open a new CodeBuddy window.
        expect(existsSync(log)).toBe(false);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});
