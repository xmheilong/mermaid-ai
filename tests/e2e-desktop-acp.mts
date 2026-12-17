/**
 * Generate through an ACP agent in the desktop shell, in the real Electron app.
 *
 * What only this can show: that the preload bridge, the main process IPC and
 * the shared `AcpHost` agree on the `acp*` calls — the engine list offers
 * CodeBuddy and OpenCode, the panel lists OpenCode's conversations through
 * `opencode acp`, a picked conversation is remembered in `acp-choices.json`,
 * and a turn streams back to the page over `ai:event`.
 *
 * Run:  npm run build, then npx tsx tests/e2e-desktop-acp.mts
 * (Opens a Mermaid-AI window for a few seconds. A fake CLI speaks ACP
 * for OpenCode, so no real agent or login is touched.)
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron } from "playwright";

let failed = false;
function check(label: string, ok: boolean, detail: string): void {
  if (ok) console.log(`✓ ${label}`);
  else {
    failed = true;
    console.error(`✗ ${label} — ${detail}`);
  }
}

const FAKE =
  `#!${process.execPath}\n` +
  String.raw`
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

const directory = mkdtempSync(join(tmpdir(), "mermaid-ai-acp-e2e-"));
const fake = join(directory, "opencode-fake.mjs");
const fakeLog = join(directory, "fake.log");
writeFileSync(fake, FAKE);
chmodSync(fake, 0o755);
const userData = join(directory, "user-data");
writeFileSync(fakeLog, "");

const app = await electron.launch({
  args: ["desktop/main.cjs", `--user-data-dir=${userData}`],
  env: {
    ...process.env,
    MERMAID_AI_OPENCODE_COMMAND: fake,
    FAKE_SESSIONS: JSON.stringify([
      {
        sessionId: "existing",
        title: "existing thread",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ]),
    FAKE_ANSWER: "flowchart TD\n  desktop --> acp",
    FAKE_LOG: fakeLog,
  },
});
const page = await app.firstWindow();
await page.addInitScript(() => {
  try {
    localStorage.setItem("graph:locale", "en");
  } catch {
    // Storage unavailable; the assertions below will say so.
  }
});
await page.reload();
await page.waitForSelector(".app", { timeout: 60_000 });

await page.getByRole("button", { name: "More" }).click();
await page.getByRole("group", { name: "More" }).getByRole("button", { name: "Chat" }).click();
await page.waitForSelector("#panel-generate");
await page.getByRole("combobox", { name: "Engine" }).waitFor();

const engines = await page
  .getByRole("combobox", { name: "Engine" })
  .locator("option")
  .allTextContents();
check(
  "the desktop offers CodeBuddy and OpenCode sessions",
  engines.includes("CodeBuddy session") && engines.includes("OpenCode session"),
  engines.join(", "),
);

await page.getByRole("combobox", { name: "Engine" }).selectOption("opencode");
await page.waitForFunction(
  () => document.querySelector(".ai-seed")?.textContent?.includes("Answered by OpenCode"),
  undefined,
  { timeout: 15_000 },
);
check("OpenCode is reported available through the ACP host", true, "");

const picker = page.getByRole("combobox", { name: "Conversation" });
await picker.waitFor({ timeout: 15_000 });
await page.waitForFunction(
  () =>
    [...document.querySelectorAll('select[aria-label="Conversation"] option')].some(
      (option) => option.textContent === "existing thread",
    ),
  undefined,
  { timeout: 15_000 },
);
check("the conversation list comes from OpenCode", true, "");

const pickerOptions = await picker.locator("option").allTextContents();
check(
  "the conversation picker has no auto-idle option",
  !pickerOptions.some((text) => /newest idle|自动/i.test(text)),
  pickerOptions.join(", "),
);
check(
  "no conversation is chosen by default",
  (await picker.inputValue()) === "" && pickerOptions.includes("Choose a conversation"),
  `${await picker.inputValue()} / ${pickerOptions.join(", ")}`,
);
const emptyComposer = page.locator(".ai-composer textarea");
check(
  "the composer asks for a conversation before sending and keeps the fixed mode placeholder",
  (await emptyComposer.isDisabled()) &&
    /Choose a conversation below before sending/.test(
      (await emptyComposer.getAttribute("title")) ?? "",
    ) &&
    ((await emptyComposer.getAttribute("placeholder")) ?? "").startsWith(
      "Current diagram mode:",
    ),
  `${await emptyComposer.isDisabled()} / ${await emptyComposer.getAttribute("placeholder")} / ${await emptyComposer.getAttribute("title")}`,
);

await picker.selectOption("existing");
await page.waitForFunction(
  () => document.querySelector(".ai-composer textarea") !== null,
  undefined,
  { timeout: 15_000 },
);
await page.waitForTimeout(300);
const choices = JSON.parse(readFileSync(join(userData, "acp-choices.json"), "utf8")) as Record<
  string,
  { folder: string; mode: string; sessionId?: string }
>;
check(
  "the chosen conversation is remembered for the document",
  Object.values(choices).some(
    (value) =>
      value.mode === "session" &&
      value.sessionId === "existing" &&
      typeof value.folder === "string",
  ),
  JSON.stringify(choices),
);

await page.locator(".ai-composer textarea").fill("add a step from the desktop");
await page.getByRole("button", { name: "Send", exact: true }).click();
await page.waitForSelector(".ai-assistant.done, .ai-assistant.error", { timeout: 30_000 });
const answer = (await page.locator(".ai-assistant").last().textContent()) ?? "";
check(
  "the turn lands in the chosen conversation and streams the answer back",
  (await page.locator(".ai-assistant.done").count()) === 1 &&
    answer.includes("desktop --> acp") &&
    readFileSync(fakeLog, "utf8").includes("load existing") &&
    readFileSync(fakeLog, "utf8").includes("prompt existing"),
  `${answer} / ${readFileSync(fakeLog, "utf8")}`,
);

await app.close();
rmSync(directory, { recursive: true, force: true });
if (failed) process.exit(1);
console.log("\nGenerate through the desktop shell borrows an ACP agent");
