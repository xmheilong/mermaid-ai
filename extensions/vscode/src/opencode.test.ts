import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findOpencode, groupByFolder, opencodeGenerate } from "./opencode";

/**
 * The OpenCode side of Generate against a CLI that speaks ACP, so what is
 * asserted is the conversation OpenCode would see: the chosen or fresh one is
 * used as asked, and a turn with no choice starts no process.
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

const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "opencode-test-")));
const fake = path.join(directory, "fake-cli.mjs");
writeFileSync(fake, FAKE);
chmodSync(fake, 0o755);

let seq = 0;

afterAll(() => {
  // Windows can hold the fake CLI open for a moment after the last turn, and
  // an EBUSY here would fail the suite after every assertion passed. Retry,
  // then leave the directory to the OS's temp cleanup rather than the test.
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // The temp directory is disposable; the assertions are what mattered.
  }
});

function turn(env: Record<string, string>, extra: Record<string, unknown> = {}) {
  const log = path.join(directory, `log-${++seq}.txt`);
  return opencodeGenerate({
    command: process.execPath,
    args: [fake],
    folder: directory,
    prompt: "why does this loop?",
    env: { ...env, FAKE_LOG: log },
    ...extra,
  }).then((text) => ({ text, log: readFileSync(log, "utf8") }));
}

describe("groupByFolder", () => {
  it("groups by the folder a conversation was started in, newest first", () => {
    const projects = groupByFolder(
      [
        {
          sessionId: "a",
          title: "older",
          cwd: "/p/one",
          running: false,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          sessionId: "b",
          title: "newer",
          cwd: "/p/one",
          running: false,
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
        {
          sessionId: "c",
          title: "elsewhere",
          cwd: "/p/two",
          running: false,
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      "/p/one",
    );
    expect(projects.map((p) => p.name)).toEqual(["one", "two"]);
    expect(projects[0].sessions.map((s) => s.sessionId)).toEqual(["b", "a"]);
  });
});

describe("findOpencode", () => {
  it("takes a full path when one is configured", () => {
    expect(findOpencode(fake)).toBe(fake);
  });

  it("has nothing to offer when the path is not executable", () => {
    const missing = path.join(directory, "nope", "opencode");
    expect(findOpencode(missing)).toBeNull();
  });
});

describe("opencodeGenerate", () => {
  const sessions = JSON.stringify([
    {
      sessionId: "newer",
      title: "busy elsewhere",
      cwd: directory,
      updatedAt: "2026-01-03T00:00:00.000Z",
    },
    {
      sessionId: "older",
      title: "older",
      cwd: directory,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      sessionId: "other",
      title: "other project",
      cwd: path.join(directory, "elsewhere"),
      updatedAt: "2026-01-04T00:00:00.000Z",
    },
  ]);

  it("refuses a turn with no conversation chosen and starts no process", async () => {
    const log = path.join(directory, `log-${++seq}.txt`);
    await expect(
      opencodeGenerate({
        command: process.execPath,
        args: [fake],
        folder: directory,
        prompt: "why does this loop?",
        env: { FAKE_LOG: log },
      }),
    ).rejects.toThrow("No conversation was chosen.");
    expect(existsSync(log)).toBe(false);
  });

  it("opens the conversation the panel chose, even another project's", async () => {
    const { log } = await turn(
      { FAKE_SESSIONS: sessions, FAKE_ANSWER: "ok" },
      { sessionId: "other" },
    );
    expect(log.split("\n")[0]).toBe("load other");
    expect(log).toContain("prompt other");
  });

  it("starts a fresh conversation when that is what the panel asked for", async () => {
    const { log } = await turn(
      { FAKE_SESSIONS: sessions, FAKE_ANSWER: "ok" },
      { newSession: true },
    );
    expect(log).not.toContain("load");
    expect(log).toContain("prompt fresh");
  });

  it("sets the configured model on a new conversation only", async () => {
    const fresh = await turn(
      { FAKE_SESSIONS: sessions, FAKE_ANSWER: "ok" },
      { newSession: true, model: "agnes/agnes-3.0-flash" },
    );
    expect(fresh.log).toContain("model agnes/agnes-3.0-flash");

    const loaded = await turn(
      { FAKE_SESSIONS: sessions, FAKE_ANSWER: "ok" },
      { sessionId: "older", model: "agnes/agnes-3.0-flash" },
    );
    expect(loaded.log).not.toContain("model ");
  });
});
