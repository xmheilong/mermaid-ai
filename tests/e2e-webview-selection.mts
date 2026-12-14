/**
 * The canvas selection, in the VS Code webview.
 *
 * Simulates the webview environment in a plain browser — stubs
 * `acquireVsCodeApi` and replays the extension's protocol faithfully (see
 * `extensions/vscode/src/editor.ts`) — then clicks an edge and watches the
 * highlight and the selection over time. The last scenario reads the same
 * link the other way: putting the caret on a statement, and finding its
 * element selected on the canvas.
 *
 * Regression for the click-flash: selecting a connection used to snap itself
 * off a moment later. The click commits the edge's corners, the write went to
 * the host, and the host's echo guard — comparing the raw message against a
 * document it had written with a padded final newline — sent the same text
 * back as a `load`. Re-parsing rebuilt the edges unselected, so in VS Code the
 * selection (and the source highlight with it) vanished, while plain web
 * never saw a round trip. `BUGGY=1` models the pre-fix guard; the default
 * models the fixed one. Both must leave the selection standing.
 *
 * `BUGGY=1` models the pre-fix echo guard (`lastFromCanvas` holding the raw
 * message while the document got the padded text); the default models the
 * fixed one.
 *
 * Run:  npx tsx tests/probe-webview-flash.mts   (against `vite preview` :4173)
 */
import { chromium } from "playwright";
import { CHANNEL, BASE } from "./env.mts";

const BUGGY = process.env.BUGGY === "1";

const DOC = `flowchart TD
  a[Start] --> b[Work]
  b --> c[Done]
  c --> a
`;

let failed = false;
function check(label: string, ok: boolean, detail: string): void {
  if (ok) console.log(`✓ ${label}`);
  else {
    failed = true;
    console.error(`✗ ${label} — ${detail}`);
  }
}

const browser = await chromium.launch({ channel: CHANNEL, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

// The VS Code webview: acquireVsCodeApi exists, postMessage goes to the
// "extension host" (an array Node polls), messages arrive as window events.
// String form: tsx's keepNames would inject a `__name` helper the page
// does not have (see tests/env.mts notes on the same trap).
await page.addInitScript({
  content: `
    const out = [];
    window.__out = out;
    window.acquireVsCodeApi = () => ({
      postMessage: (msg) => out.push(structuredClone(msg)),
      getState: () => undefined,
      setState: () => undefined,
    });
    window.__hostSend = (msg) => {
      window.dispatchEvent(new MessageEvent("message", { data: msg }));
    };
  `,
});

await page.goto(`${BASE}/`);
await page.waitForSelector(".cm-editor");
await page.waitForTimeout(800);

/** What the webview posts to the extension host, and how the host answers. */
interface HostMessage {
  type?: string;
  code?: string;
}
interface WebviewWindow {
  __out: HostMessage[];
  __hostSend: (msg: HostMessage) => void;
}

/** Drain what the webview posted, answering the way the extension would. */
async function drainExtensionSide(doc: { text: string }): Promise<void> {
  const inbox: HostMessage[] = await page.evaluate(() =>
    (window as unknown as WebviewWindow).__out.splice(
      0,
      (window as unknown as WebviewWindow).__out.length,
    ),
  );
  for (const msg of inbox) {
    console.log(`    webview→host ${JSON.stringify(msg)}`);
    if (msg.type === "ready") {
      await page.evaluate(
        (c) => (window as unknown as WebviewWindow).__hostSend({ type: "load", code: c }),
        doc.text,
      );
      console.log("    host→webview load (initial)");
      continue;
    }
    if (msg.type !== "change") continue;
    // `applyFromCanvas`, then the `changed` echo guard — exactly as
    // editor.ts has them, pre-fix and post-fix.
    const code = msg.code!;
    const written = code.endsWith("\n") ? code : `${code}\n`;
    if (BUGGY ? code === doc.text : written === doc.text) continue;
    const lastFromCanvas = BUGGY ? code : written;
    doc.text = written;
    if (doc.text !== lastFromCanvas) {
      await page.evaluate(
        (c) => (window as unknown as WebviewWindow).__hostSend({ type: "load", code: c }),
        doc.text,
      );
      console.log("    host→webview load (echo — the guard missed our own write)");
    }
  }
}

const doc = { text: DOC };

// Initial ready → load handshake.
await drainExtensionSide(doc);
await page.waitForTimeout(1200);

const highlighted = async () => page.locator(".cm-content .cm-selected-line").count();
const edgeSelected = async () => page.locator(".react-flow__edge.selected").count();

/** Click an edge the way a user does: at the midpoint of its drawn path. */
async function clickFirstEdge(): Promise<void> {
  const box = await page.locator(".react-flow__edge-path").first().boundingBox();
  if (!box) throw new Error("no edge path to click");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/* ---------- scenario 1: click an edge on a settled document ---------- */
console.log("--- scenario 1: plain edge click, no prior edit ---");
await clickFirstEdge();
await page.waitForTimeout(300);
check(
  "highlight present right after the click",
  (await highlighted()) > 0,
  `${await highlighted()} rows`,
);
await drainExtensionSide(doc);
await page.waitForTimeout(1500);
check(
  "highlight still present after 1.5s",
  (await highlighted()) > 0,
  `${await highlighted()} rows`,
);
check(
  "edge still selected on the canvas",
  (await edgeSelected()) === 1,
  `${await edgeSelected()} selected`,
);

/* ---------- scenario 2: canvas edit, then click the new edge ---------- */
console.log("--- scenario 2: drag a node (canvas edit), then click an edge ---");
const node = await page.locator(".react-flow__node").first().boundingBox();
if (node) {
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2);
  await page.mouse.down();
  await page.mouse.move(node.x + node.width / 2 + 60, node.y + node.height / 2 + 40, {
    steps: 8,
  });
  await page.mouse.up();
}
await page.waitForTimeout(1500); // change debounce (300ms) + round trip
await drainExtensionSide(doc);
await page.waitForTimeout(800);

await clickFirstEdge();
await page.waitForTimeout(300);
check(
  "highlight present right after the click",
  (await highlighted()) > 0,
  `${await highlighted()} rows`,
);
await drainExtensionSide(doc);
await page.waitForTimeout(1500);
check(
  "highlight still present after 1.5s",
  (await highlighted()) > 0,
  `${await highlighted()} rows`,
);
check(
  "edge still selected on the canvas",
  (await edgeSelected()) === 1,
  `${await edgeSelected()} selected`,
);

/* ---------- scenario 3: the caret selects on the canvas ---------- */
console.log("--- scenario 3: caret on a statement selects its element ---");
const doc3 = "flowchart TD\n  a[Start]\n  b[Work]\n  a --> b\n";
doc.text = doc3;
await page.evaluate(
  (c) => (window as unknown as WebviewWindow).__hostSend({ type: "load", code: c }),
  doc3,
);
await page.waitForTimeout(800);

const nodeSelected = async () => page.locator(".react-flow__node.selected").count();
const caretTo = async (line: number) => {
  await page.locator(".cm-line").nth(line).click();
  await page.waitForTimeout(250);
};

await caretTo(1);
check(
  "a declaration line selects its node",
  (await nodeSelected()) === 1,
  `${await nodeSelected()} nodes`,
);
check("and no connection", (await edgeSelected()) === 0, `${await edgeSelected()} edges`);

await caretTo(3);
check(
  "a connection line selects its edge",
  (await edgeSelected()) === 1,
  `${await edgeSelected()} edges`,
);
check(
  "and not the nodes it joins",
  (await nodeSelected()) === 0,
  `${await nodeSelected()} nodes`,
);

await caretTo(0);
check(
  "a line with no element clears the selection",
  (await edgeSelected()) === 0 && (await nodeSelected()) === 0,
  `${await edgeSelected()} edges, ${await nodeSelected()} nodes`,
);

/* ---------- scenario 4: an element off screen is brought into view ---------- */
console.log("--- scenario 4: caret on an off-screen element brings it into view ---");
const doc4 = ["flowchart TD", "  a[Top]"];
for (let i = 0; i < 12; i++) doc4.push(`  a --> m${i}[Step ${i}]`);
doc.text = `${doc4.join("\n")}\n`;
await page.evaluate(
  (c) => (window as unknown as WebviewWindow).__hostSend({ type: "load", code: c }),
  doc.text,
);
await page.waitForTimeout(1000);

// Pan the drawing away from the top-left corner, so the first box is gone
// from the viewport.
const pane = await page.locator(".canvas-wrap").boundingBox();
if (pane) {
  await page.mouse.move(pane.x + 80, pane.y + 80);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(pane.x + 700, pane.y + 600, { steps: 10 });
  await page.mouse.up({ button: "middle" });
}
await page.waitForTimeout(300);

const inView = async (id: string): Promise<boolean> => {
  const box = await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
  const view = await page.locator(".canvas-wrap").boundingBox();
  if (!box || !view) return false;
  return (
    box.x + box.width > view.x &&
    box.x < view.x + view.width &&
    box.y + box.height > view.y &&
    box.y < view.y + view.height
  );
};

await caretTo(1);
await page.waitForTimeout(600); // the fit runs over 300ms
check(
  "the element selected by the caret is in view",
  await inView("a"),
  `a at ${JSON.stringify(await page.locator('.react-flow__node[data-id="a"]').boundingBox())}`,
);

await browser.close();
process.exit(failed ? 1 : 0);
