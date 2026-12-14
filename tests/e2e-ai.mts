/**
 * The Generate (AI) panel, as a conversation against the stub provider.
 *
 * The dev server runs the AI pipeline on a fake brain (`src/ai/fake.ts`) that
 * streams and threads like a real one. What is pinned here is the contract the
 * product now has: an answer arrives in the thread with its words and the
 * diagram it proposes, and **the drawing never changes** — there is no undo
 * button because there is nothing to undo, no change list because nothing
 * landed, and the preview is read-only. Stop still leaves both alone.
 *
 * Run:  npm run dev, then npx tsx tests/e2e-ai.mts
 */
import { chromium } from "playwright";
import { BASE, CHANNEL } from "./env.mts";

let failed = false;

function check(label: string, ok: boolean, detail: string): void {
  if (ok) {
    console.log(`✓ ${label}`);
  } else {
    failed = true;
    console.error(`✗ ${label} — ${detail}`);
  }
}

interface StoreView {
  aiTurns: Array<{ request: string; state: string; answer: string; error: string | null }>;
  code: string;
}

const browser = await chromium.launch({ channel: CHANNEL, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(BASE);
await page.waitForFunction(
  () =>
    (window as unknown as { __graphTest?: { ready(): boolean } }).__graphTest?.ready() ?? false,
  undefined,
  { timeout: 60_000 },
);

/** The store, from the dev-only test hook. */
const ws = () =>
  page.evaluate((): StoreView => {
    const s = (
      window as unknown as {
        __graphTest: {
          store: {
            getState(): {
              aiTurns: Array<{
                request: string;
                state: string;
                answer: string;
                error: string | null;
              }>;
              code: string;
            };
          };
        };
      }
    ).__graphTest.store.getState();
    return { aiTurns: s.aiTurns, code: s.code };
  });

const last = (s: StoreView) => s.aiTurns[s.aiTurns.length - 1];

const openGenerateTab = async () => {
  await page.getByRole("button", { name: "More" }).click();
  await page
    .getByRole("group", { name: "More" })
    .getByRole("button", { name: "Generate" })
    .click();
  await page.waitForSelector("#panel-generate");
  // The panel itself loads when its tab is first opened.
  await page.waitForSelector("#panel-generate .ai-panel");
};

const waitForState = (state: string) =>
  page.waitForFunction(
    (want) => {
      const s = (
        window as unknown as {
          __graphTest: { store: { getState(): { aiTurns: Array<{ state: string }> } } };
        }
      ).__graphTest.store.getState();
      const latest = s.aiTurns[s.aiTurns.length - 1];
      return latest ? latest.state === want : want === "idle";
    },
    state,
    { timeout: 30_000 },
  );

const request = async (text: string) => {
  await page.locator(".ai-composer textarea.ai-request").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};

/* ---------- the panel opens as a conversation ---------- */

await openGenerateTab();
check(
  "the thread starts with an invitation",
  (await page.locator(".ai-seed").count()) === 1,
  "no seed line",
);
check(
  "the model choice offers both Qwen sizes",
  (await page.locator("select[aria-label='Model'] option").allTextContents()).length === 2,
  (await page.locator("select[aria-label='Model'] option").allTextContents()).join(", "),
);

/* ---------- one answer, shown as words and a picture ---------- */

const canvasBefore = (await ws()).code;
await request("make the checkout clearer");
await waitForState("done");
const first = await ws();
check(
  "the answer arrives in the thread, with the diagram it proposes",
  first.aiTurns.length === 1 && last(first).answer.includes("```mermaid"),
  JSON.stringify(last(first).answer.slice(0, 40)),
);
// The preview parses and lays the suggestion out asynchronously, and says
// "rendering" until it has: that hint is not yet the picture, so wait for the
// settled form — or for an error, which the check below then reports.
await page.waitForSelector(
  ".ai-answer-preview .react-flow, .ai-answer-preview .preview-error",
  { timeout: 30_000 },
);
check(
  "the bubble shows the source and a read-only picture",
  (await page.locator(".ai-assistant .ai-answer-code").count()) === 1 &&
    (await page.locator(".ai-assistant .ai-answer-preview .react-flow").count()) === 1,
  `${await page.locator(".ai-answer-code").count()} code blocks`,
);
check(
  "the drawing does not change: nothing landed on the canvas",
  first.code === canvasBefore,
  JSON.stringify({ before: canvasBefore.slice(0, 24), after: first.code.slice(0, 24) }),
);
check(
  "no exchange offers a way back, because nothing was put anywhere",
  (await page.getByRole("button", { name: "Undo this change", exact: true }).count()) === 0 &&
    (await page.locator(".ai-changes, .ai-applied").count()) === 0,
  "an undo or a change list appeared",
);

/* ---------- follow-ups thread, still without touching the document ---------- */

await request("colour it blue");
await waitForState("done");
await request("a sign-in flow as a sequence diagram");
await waitForState("done");
const threaded = await ws();
check(
  "each follow-up threads its own exchange",
  threaded.aiTurns.length === 3 &&
    (await page.locator(".ai-user").count()) === 3 &&
    (await page.locator(".ai-assistant").count()) === 3,
  `${threaded.aiTurns.length} turns, ${await page.locator(".ai-user").count()} bubbles`,
);
check(
  "the proposed kind follows the request",
  threaded.aiTurns[2].answer.includes("sequenceDiagram"),
  JSON.stringify(threaded.aiTurns[2].answer.slice(0, 40)),
);
check(
  "three answers later, the canvas is still the one the person drew",
  threaded.code === canvasBefore,
  JSON.stringify(threaded.code.slice(0, 24)),
);
// Three exchanges are taller than the thread, so this is the real question and
// not a trivially true one: the newest answer must be in view, picture and all.
const atEnd = () =>
  page.evaluate(() => {
    const el = document.querySelector(".ai-thread") as HTMLElement;
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  });
check(
  "the conversation follows its own end",
  (await atEnd()) <= 2,
  `${await atEnd()}px short of the last line`,
);

/* ---------- New conversation starts over ---------- */

await page.getByRole("button", { name: "New conversation", exact: true }).click();
const cleared = await ws();
check(
  "New conversation forgets the thread and keeps the drawing",
  cleared.aiTurns.length === 0 &&
    (await page.locator(".ai-user").count()) === 0 &&
    cleared.code === canvasBefore,
  `${cleared.aiTurns.length} turns left`,
);

/* ---------- Stop leaves both thread and document alone ---------- */

await request("make the checkout clearer");
await page.getByRole("button", { name: "Stop", exact: true }).click();
await waitForState("idle");
const stopped = await ws();
check(
  "Stop abandons the half-answered turn and keeps the document",
  stopped.aiTurns.length === 0 && stopped.code === canvasBefore,
  JSON.stringify(stopped),
);

await browser.close();
console.log(
  failed
    ? "\nGenerate FAILED"
    : "\nthe Generate conversation answers, shows its diagram, and never edits the canvas",
);
process.exit(failed ? 1 : 0);
