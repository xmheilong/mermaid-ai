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
    if (process.env.FAKE_HANG_PROMPT === "1") return;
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
  for (const key of ["FAKE_LOG", "FAKE_SESSIONS", "FAKE_ANSWER", "FAKE_HANG_PROMPT"]) {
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

    await expect(acp.choose("opencode", "auto")).rejects.toThrow(
      "Unknown conversation choice.",
    );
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
  });

  it("refuses a turn when no conversation is chosen, without starting a CLI", async () => {
    const log = path.join(directory, `log-${++seq}.txt`);
    process.env.FAKE_LOG = log;
    process.env.FAKE_SESSIONS = "[]";
    const { acp } = host({ document: "doc-unpicked" });

    const events: unknown[] = [];
    await acp.chat("opencode", "r-none", [{ role: "user", content: "hi" }], (e) =>
      events.push(e),
    );
    expect(events).toEqual([
      { type: "ai:error", requestId: "r-none", reason: "no-session", detail: "" },
    ]);
    expect(existsSync(log)).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "stops a running CodeBuddy turn when its window closes",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-host-window-gone-"));
      const endpoints = path.join(home, ".codebuddy", "ide-acp");
      mkdirSync(endpoints, { recursive: true });
      const endpoint = path.join(endpoints, "open.json");
      writeFileSync(
        endpoint,
        JSON.stringify({
          socket: "/tmp/s.sock",
          token: "t",
          cwd: directory,
          pid: process.pid,
          updatedAt: 1,
        }),
      );
      process.env.FAKE_HANG_PROMPT = "1";
      try {
        await withHome(home, async () => {
          const { acp } = host({ document: "doc-window-gone" });
          await acp.choose("codebuddy", { folder: directory, sessionId: "one" });
          const events: unknown[] = [];
          const running = acp.chat(
            "codebuddy",
            "r-watch",
            [{ role: "user", content: "review" }],
            (event) => events.push(event),
          );
          await new Promise((resolve) => setTimeout(resolve, 200));
          rmSync(endpoint);
          await running;
          expect(events).toContainEqual({
            type: "ai:error",
            requestId: "r-watch",
            reason: "folder-gone",
            detail: "",
          });
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses to spawn CodeBuddy's CLI when the chosen conversation's window is gone",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-host-home-"));
      const log = path.join(directory, `log-${++seq}.txt`);
      process.env.FAKE_LOG = log;
      process.env.FAKE_SESSIONS = "[]";
      process.env.FAKE_ANSWER = "should not be reached";
      try {
        await withHome(home, async () => {
          const { acp } = host({ document: "doc-codebuddy-none" });
          await acp.choose("codebuddy", { folder: directory, sessionId: "one" });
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
  it.skipIf(process.platform === "win32")(
    "is available from another folder when a CodeBuddy window has any folder open",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-host-other-"));
      const project = path.join(home, "project");
      const scratch = path.join(home, "scratch");
      mkdirSync(project, { recursive: true });
      mkdirSync(scratch, { recursive: true });
      const endpoints = path.join(home, ".codebuddy", "ide-acp");
      mkdirSync(endpoints, { recursive: true });
      writeFileSync(
        path.join(endpoints, "open.json"),
        JSON.stringify({
          socket: "/tmp/s.sock",
          token: "t",
          cwd: project,
          pid: process.pid,
          updatedAt: 1,
        }),
      );
      process.env.FAKE_SESSIONS = JSON.stringify([
        { sessionId: "one", title: "first", updatedAt: "2026-01-01T00:00:00.000Z" },
      ]);
      try {
        await withHome(home, async () => {
          const { acp } = host({ folder: scratch, document: "doc-scratch" });
          expect(await acp.status("codebuddy")).toEqual({ available: true, detail: "" });
          const listed = await acp.sessions("codebuddy");
          expect(listed.projects.map((p) => p.folder)).toEqual([project]);
          expect(listed.projects[0].sessions.map((s) => s.sessionId)).toEqual(["one"]);
          expect(listed.folder).toBe(scratch);
          expect(listed.folderOpen).toBe(false);

          const { acp: inProject } = host({ folder: project, document: "doc-project" });
          expect((await inProject.sessions("codebuddy")).folderOpen).toBe(true);

          await acp.choose("codebuddy", { folder: project, sessionId: "one" });
          const events: unknown[] = [];
          await acp.chat("codebuddy", "r-other", [{ role: "user", content: "hi" }], (e) =>
            events.push(e),
          );
          expect(events).toContainEqual({ type: "ai:done", requestId: "r-other", text: "" });
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});

describe("a host pinned to the project open in CodeBuddy", () => {
  const publish = (home: string, name: string, cwd: string) => {
    const endpoints = path.join(home, ".codebuddy", "ide-acp");
    mkdirSync(endpoints, { recursive: true });
    writeFileSync(
      path.join(endpoints, `${name}.json`),
      JSON.stringify({
        socket: "/tmp/s.sock",
        token: "t",
        cwd,
        pid: process.pid,
        updatedAt: 1,
      }),
    );
  };

  it.skipIf(process.platform === "win32")(
    "lists only the pinned project's conversations and ignores choices from other folders",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-pinned-home-"));
      const other = path.join(home, "other");
      mkdirSync(other, { recursive: true });
      process.env.FAKE_LOG = path.join(directory, `log-${++seq}.txt`);
      process.env.FAKE_SESSIONS = JSON.stringify([
        { sessionId: "one", title: "first", updatedAt: "2026-01-01T00:00:00.000Z" },
      ]);
      try {
        await withHome(home, async () => {
          publish(home, "pinned", realpathSync(directory));
          publish(home, "elsewhere", realpathSync(other));
          const store = memoryStore();
          store.data.set("mermaid-ai.acpChoice:doc-pinned", {
            folder: other,
            mode: "session",
            sessionId: "foreign",
          });
          const acp = new AcpHost({
            folder: () => directory,
            document: () => "doc-pinned",
            store,
            command: (engine) => (engine === "opencode" ? process.execPath : fake),
            lockedFolder: () => directory,
          });

          expect(await acp.status("codebuddy")).toEqual({ available: true, detail: "" });
          const listed = await acp.sessions("codebuddy");
          expect(listed.projects.map((p) => p.folder)).toEqual([directory]);
          expect(listed.projects[0].sessions.map((s) => s.sessionId)).toEqual(["one"]);
          expect(listed.choice).toBeNull();
          expect(listed.folderOpen).toBe(true);

          await expect(
            acp.choose("codebuddy", { folder: other, sessionId: "two" }),
          ).rejects.toThrow("another project");
          await acp.choose("codebuddy", { folder: directory, sessionId: "one" });
          expect(await acp.sessions("codebuddy")).toMatchObject({
            choice: { folder: directory, sessionId: "one" },
          });
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "never attaches to a parent window (the home-directory CodeBuddy)",
    async () => {
      const home = mkdtempSync(path.join(tmpdir(), "acp-pinned-parent-"));
      const project = path.join(home, "project");
      mkdirSync(project, { recursive: true });
      try {
        await withHome(home, async () => {
          publish(home, "home", home);
          const acp = new AcpHost({
            folder: () => project,
            document: () => "doc-parent",
            store: memoryStore(),
            command: (engine) => (engine === "opencode" ? process.execPath : fake),
            lockedFolder: () => project,
          });

          expect(await acp.status("codebuddy")).toEqual({
            available: false,
            detail: "no-window",
          });
          const listed = await acp.sessions("codebuddy");
          expect(listed.projects).toEqual([]);
          expect(listed.choice).toBeNull();

          await acp.choose("codebuddy", { folder: project, sessionId: "one" });
          const events: unknown[] = [];
          await acp.chat("codebuddy", "r5", [{ role: "user", content: "hi" }], (e) =>
            events.push(e),
          );
          expect(events).toEqual([
            { type: "ai:error", requestId: "r5", reason: "folder-gone", detail: "" },
          ]);
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );
});
