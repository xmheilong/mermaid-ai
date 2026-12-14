/**
 * E2E: does `mermaidLayout` read the same geometry the preview is drawn from?
 *
 * The point of taking positions out of Mermaid's own render is that the canvas
 * then stands where the preview stands. This drives both and compares them
 * node by node, in the diagram's own coordinates:
 *
 *   - the extracted `{x,y,w,h}` (converted back to absolute, since a subgraph
 *     child is stored relative to its group),
 *   - the preview SVG's own `<g class="node">` transform + `getBBox()`.
 *
 * Connections are compared the same way: the corners the canvas routes each
 * line through against the `Q` control points in the preview's own path data
 * — where a line turns is half of looking the same — and the two sides'
 * lettering size for a connection's words, which has to agree for the plates
 * to sit the same way.
 *
 * A pass means every node and every corner is within 2px of where Mermaid
 * put it.
 *
 * Run:  npm run dev, then npx tsx tests/e2e-mermaid-layout.mts
 */
import { chromium } from "playwright";
import { CHANNEL, codeUrl } from "./env.mts";
import { edgeCorners } from "../src/model/edgePath";

const CODE = `flowchart LR
  U[用户请求] --> D[守护进程 feishu-dygdapi 清单/私钥/上级前缀]
  D -->|提取数据 wxUrl| C[CRX 站 crx.olymshop.xyz Worker 全量包 / 导数服务]
  C -->|包数 CRX| G[Google 云端]
  C --> M[本机电脑 软件 CRX / 附件两个 Worker / 倍思]
  M -->|更新数据飞书| F[飞书]
  M -->|同步数据网盘| B[百度网盘]
  D -->|下载数据 wxlink| X[行业服务 统计数据 每日定时执行]
  C -->|包数| NODE-12[编号节点]
  DAEMON-NODE[守护进程 daemon-2] --> M
  subgraph S1[统计任务]
    X -->|拉取数据| Y[清单/秘钥/CRX 数据库/附件 Worker]
  end
  X -->|回写| M`;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const browser = await chromium.launch({ channel: CHANNEL, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  // `tsx` compiles named functions with a `__name` helper; code passed to
  // `page.evaluate` runs in the page, where that helper does not exist.
  await page.addInitScript(() => {
    (window as unknown as { __name?: (fn: unknown) => unknown }).__name = (fn) => fn;
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.error("[console]", m.text());
  });
  await page.goto(codeUrl(CODE));
  await page.waitForFunction(
    () =>
      (window as unknown as { __graphTest?: { ready: () => boolean } }).__graphTest?.ready(),
    undefined,
    { timeout: 30000 },
  );

  // What the editor would store: parent-relative boxes straight out of Mermaid,
  // and the corners it turned each connection through.
  const read = (await page.evaluate(() =>
    (
      window as unknown as {
        __graphTest: {
          mermaidLayout: () => Promise<{
            positions: Record<string, Box>;
            edgePoints: Record<string, Array<{ x: number; y: number }>>;
          }>;
        };
      }
    ).__graphTest.mermaidLayout(),
  )) as {
    positions: Record<string, Box>;
    edgePoints: Record<string, Array<{ x: number; y: number }>>;
  };
  const layout = read.positions;

  // What the editor actually placed. This is the end-to-end half: a document
  // with no positions comment is laid out through `derivePositions`, so these
  // numbers are the ones the canvas is drawing.
  const placed = (await page.evaluate(() =>
    (
      window as unknown as {
        __graphTest: {
          store: {
            getState: () => {
              nodes: Array<{
                id: string;
                parentId?: string;
                position: { x: number; y: number };
                style?: { width?: number; height?: number };
              }>;
            };
          };
        };
      }
    ).__graphTest.store
      .getState()
      .nodes.map((n) => ({
        id: n.id,
        parentId: n.parentId,
        box: {
          x: n.position.x,
          y: n.position.y,
          w: Number(n.style?.width ?? 0),
          h: Number(n.style?.height ?? 0),
        } as Box,
      })),
  )) as Array<{ id: string; parentId?: string; box: Box }>;

  const parents = placed.map((n) => ({ id: n.id, parentId: n.parentId }));

  // The corners the canvas is actually routing each connection through —
  // attached by `withDerivedPoints` during the same derivation that placed
  // the boxes above.
  const canvasEdges = (await page.evaluate(() =>
    (
      window as unknown as {
        __graphTest: {
          store: {
            getState: () => {
              edges: Array<{
                id: string;
                source: string;
                target: string;
                data?: { points?: Array<{ x: number; y: number }> };
              }>;
            };
          };
        };
      }
    ).__graphTest.store
      .getState()
      .edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        points: e.data?.points ?? [],
      })),
  )) as Array<{
    id: string;
    source: string;
    target: string;
    points: Array<{ x: number; y: number }>;
  }>;

  // The preview, drawn by Mermaid itself: the reference geometry. It opens
  // over the source panel, since the Preview tab no longer exists.
  await page.getByRole("button", { name: "Expand" }).click();
  await page.waitForSelector(".preview-full svg", { timeout: 15000 });
  await page.waitForTimeout(500);

  const preview = (await page.evaluate(
    (known: string[]) => {
      const svg = document.querySelector(".preview-full svg");
      if (!svg) return [];
      const out: Array<{ id: string; box: Box }> = [];
      const measure = (el: Element, id: string) => {
        const b = (el as SVGGraphicsElement).getBBox();
        const m = /translate\(\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)/.exec(
          el.getAttribute("transform") ?? "",
        );
        const tx = m ? Number(m[1]) : 0;
        const ty = m ? Number(m[2]) : 0;
        out.push({ id, box: { x: b.x + tx, y: b.y + ty, w: b.width, h: b.height } });
      };
      for (const el of svg.querySelectorAll("g.node")) {
        const domId = el.getAttribute("id") ?? "";
        const id = domId.replace(/^.*-flowchart-/, "").replace(/-\d+$/, "");
        if (!id || id === domId) continue;
        measure(el, id);
      }
      // A cluster's id is the render id and the group id glued together, and the
      // render id is not knowable from here — so match the suffix against the
      // groups the document actually has, longest first.
      for (const el of svg.querySelectorAll("g.cluster")) {
        const domId = el.getAttribute("id") ?? "";
        const id = known
          .filter((k) => domId === k || domId.endsWith(`-${k}`))
          .sort((a, b) => b.length - a.length)[0];
        if (id) measure(el, id);
      }
      return out;
    },
    parents.map((n) => n.id),
  )) as Array<{ id: string; box: Box }>;

  // The preview's own connection paths, and how big both sides letter a
  // connection's words.
  const previewPaths = (await page.evaluate(() =>
    [...document.querySelectorAll(".preview-full svg g.edgePaths path")].map((p) => ({
      dataId: p.getAttribute("data-id") ?? "",
      d: p.getAttribute("d") ?? "",
    })),
  )) as Array<{ dataId: string; d: string }>;

  const fonts = (await page.evaluate(() => {
    const canvas = document.querySelector(".edge-label");
    const preview = document.querySelector(
      ".preview-full svg g.edgeLabel .label div, .preview-full svg g.edgeLabel div",
    );
    return {
      canvas: canvas ? getComputedStyle(canvas).fontSize : null,
      preview: preview ? getComputedStyle(preview).fontSize : null,
    };
  })) as { canvas: string | null; preview: string | null };

  // Parent-relative back to absolute, the way the preview draws it.
  const parentOf = new Map(parents.map((n) => [n.id, n.parentId]));
  const absolute = (id: string): Box | null => {
    const p = layout[id];
    if (!p) return null;
    const parentId = parentOf.get(id);
    const above = parentId ? absolute(parentId) : null;
    return {
      x: p.x + (above?.x ?? 0),
      y: p.y + (above?.y ?? 0),
      w: p.w,
      h: p.h,
    };
  };

  const byId = new Map(preview.map((p) => [p.id, p.box]));
  const rows: Array<{ id: string; dx: number; dy: number; dw: number; dh: number }> = [];
  const missing: string[] = [];

  for (const n of parents) {
    const mine = absolute(n.id);
    const theirs = byId.get(n.id);
    if (!mine || !theirs) {
      missing.push(n.id);
      continue;
    }
    rows.push({
      id: n.id,
      dx: Math.abs(mine.x - theirs.x),
      dy: Math.abs(mine.y - theirs.y),
      dw: Math.abs(mine.w - theirs.w),
      dh: Math.abs(mine.h - theirs.h),
    });
  }

  // The same comparison for what the editor placed: if the canvas fell back to
  // ELK, or dropped the sizes, these are the numbers that show it.
  const placedById = new Map(placed.map((n) => [n.id, n]));
  const placedAbsolute = (id: string): Box | null => {
    const n = placedById.get(id);
    if (!n) return null;
    const above = n.parentId ? placedAbsolute(n.parentId) : null;
    return { ...n.box, x: n.box.x + (above?.x ?? 0), y: n.box.y + (above?.y ?? 0) };
  };
  const placedRows: Array<{ id: string; d: number }> = [];
  const placedMissing: string[] = [];
  for (const n of parents) {
    const mine = placedAbsolute(n.id);
    const theirs = byId.get(n.id);
    if (!mine || !theirs) {
      placedMissing.push(n.id);
      continue;
    }
    placedRows.push({
      id: n.id,
      d: Math.max(
        Math.abs(mine.x - theirs.x),
        Math.abs(mine.y - theirs.y),
        Math.abs(mine.w - theirs.w),
        Math.abs(mine.h - theirs.h),
      ),
    });
  }
  const placedWorst = placedRows.reduce((acc, r) => Math.max(acc, r.d), 0);

  // A child has to land inside its container as well: the parent-relative
  // conversion can be wrong while every absolute number still reads right.
  const outside: string[] = [];
  for (const n of parents) {
    if (!n.parentId) continue;
    const child = absolute(n.id);
    const parent = absolute(n.parentId);
    if (!child || !parent) continue;
    const fits =
      child.x >= parent.x - 1 &&
      child.y >= parent.y - 1 &&
      child.x + child.w <= parent.x + parent.w + 1 &&
      child.y + child.h <= parent.y + parent.h + 1;
    if (!fits) outside.push(n.id);
  }

  // Where the canvas turns each line, against where the preview's own path
  // turns. The preview names a path `L_⟨source⟩_⟨target⟩_⟨n⟩`, which splits
  // back into two names only against the ids this document has; the trailing
  // number counts within a pair but skips one, so within a pair the k-th path
  // is the k-th edge in document order — the same pairing the layout uses.
  const knownIds = new Set(parents.map((n) => n.id));
  const modelByPair = new Map<string, typeof canvasEdges>();
  for (const e of canvasEdges) {
    const pair = `${e.source}>${e.target}`;
    modelByPair.set(pair, [...(modelByPair.get(pair) ?? []), e]);
  }
  const drawnByPair = new Map<
    string,
    Array<{ n: number; corners: Array<{ x: number; y: number }> }>
  >();
  for (const p of previewPaths) {
    const m = /^L_(.+)_(\d+)$/.exec(p.dataId);
    if (!m) continue;
    const corners = edgeCorners(p.d);
    if (corners === null) continue;
    const rest = m[1];
    let source = "";
    let target = "";
    let splits = 0;
    for (let i = rest.indexOf("_"); i >= 0; i = rest.indexOf("_", i + 1)) {
      const a = rest.slice(0, i);
      const b = rest.slice(i + 1);
      if (a === b || !knownIds.has(a) || !knownIds.has(b)) continue;
      if (!modelByPair.has(`${a}>${b}`)) continue;
      source = a;
      target = b;
      splits++;
    }
    if (splits !== 1) continue;
    const pair = `${source}>${target}`;
    drawnByPair.set(pair, [...(drawnByPair.get(pair) ?? []), { n: Number(m[2]), corners }]);
  }

  const cornerDeltas: number[] = [];
  const cornerMismatch: string[] = [];
  let bent = 0;
  for (const [pair, list] of drawnByPair) {
    const targets = modelByPair.get(pair) ?? [];
    list.sort((a, b) => a.n - b.n);
    for (let i = 0; i < list.length; i++) {
      const target = targets[i];
      const theirs = list[i].corners;
      if (!target || theirs.length === 0) continue;
      bent++;
      if (target.points.length !== theirs.length) {
        cornerMismatch.push(`${target.id} ${target.points.length}≠${theirs.length}`);
        continue;
      }
      for (let k = 0; k < theirs.length; k++) {
        cornerDeltas.push(
          Math.max(
            Math.abs(target.points[k].x - theirs[k].x),
            Math.abs(target.points[k].y - theirs[k].y),
          ),
        );
      }
    }
  }
  const cornerWorst = cornerDeltas.reduce((acc, d) => Math.max(acc, d), 0);
  const fontOk = fonts.canvas !== null && fonts.canvas === fonts.preview;
  console.log(
    `corners: ${bent} bent edges, ${cornerDeltas.length} points, worst ${cornerWorst.toFixed(2)}px, ` +
      `mismatched [${cornerMismatch.join(", ")}]`,
  );
  console.log(`edge label font: canvas ${fonts.canvas} vs preview ${fonts.preview}`);

  const worst = { id: "", dx: 0, dy: 0, dw: 0, dh: 0, d: 0 };
  for (const r of rows) {
    const d = Math.max(r.dx, r.dy, r.dw, r.dh);
    worst.dx = Math.max(worst.dx, r.dx);
    worst.dy = Math.max(worst.dy, r.dy);
    worst.dw = Math.max(worst.dw, r.dw);
    worst.dh = Math.max(worst.dh, r.dh);
    if (d > worst.d) {
      worst.d = d;
      worst.id = r.id;
    }
  }

  for (const r of rows)
    console.log(
      `${r.id.padEnd(4)} Δx=${r.dx.toFixed(2)} Δy=${r.dy.toFixed(2)} ` +
        `Δw=${r.dw.toFixed(2)} Δh=${r.dh.toFixed(2)}`,
    );
  console.log(
    `nodes=${rows.length} missing=[${missing.join(",")}] ` +
      `worst=${worst.id} Δx=${worst.dx.toFixed(2)} Δy=${worst.dy.toFixed(2)} ` +
      `Δw=${worst.dw.toFixed(2)} Δh=${worst.dh.toFixed(2)}`,
  );
  console.log(
    `placed=${placedRows.length}/${parents.length} missing=[${placedMissing.join(",")}] ` +
      `worst=${placedWorst.toFixed(2)}px`,
  );
  // The sizes this produces are content-driven, which is the other half of the
  // point: the canvas stops drawing every box at 54 high.
  console.log(
    "heights:",
    parents.map((n) => `${n.id}=${Math.round(layout[n.id]?.h ?? 0)}`).join(" "),
  );

  const TOL = 2;
  const failed = rows.filter((r) => Math.max(r.dx, r.dy, r.dw, r.dh) > TOL);
  if (
    missing.length > 0 ||
    failed.length > 0 ||
    outside.length > 0 ||
    placedMissing.length > 0 ||
    placedWorst > TOL ||
    cornerMismatch.length > 0 ||
    cornerWorst > TOL ||
    bent === 0 ||
    !fontOk
  ) {
    console.error(
      `FAIL: ${missing.length} missing, ${failed.length} over ${TOL}px, ` +
        `${outside.length} outside their container [${outside.join(",")}], ` +
        `placed ${placedWorst.toFixed(2)}px worst with ${placedMissing.length} missing, ` +
        `corners ${cornerMismatch.length} mismatched / ${cornerWorst.toFixed(2)}px worst ` +
        `over ${bent} bent, font ${fonts.canvas} vs ${fonts.preview}`,
    );
    process.exitCode = 1;
  } else {
    console.log(
      `PASS: all ${rows.length} boxes within ${TOL}px, children inside their containers, ` +
        `canvas placed ${placedRows.length}/${parents.length} the same, ` +
        `${bent} bent connections turning within ${TOL}px, labels lettered ${fonts.canvas}`,
    );
  }
} finally {
  await browser.close();
}
