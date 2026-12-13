/**
 * Positions taken from Mermaid's own layout.
 *
 * The editor has two ways a diagram can come into being, and they want
 * different things from geometry:
 *
 *   - **the code changed** — the positions are *derived*. Nobody chose them,
 *     so the right answer is whatever Mermaid itself would draw: that is the
 *     picture the preview shows, and the one the file is expected to look
 *     like. `autoLayout` (ELK) is the fallback for environments with no DOM,
 *     but in a browser this is strictly better, because the sizes fed to the
 *     layout are the ones the boxes actually have.
 *   - **the diagram was edited** — the positions are *authored*. They live in
 *     the `%% graph:positions` comment and must survive; nothing here is
 *     consulted then.
 *
 * So this asks Mermaid to draw once, reads the geometry back out of the SVG,
 * and hands it to `placeNodes`. The canvas stays editable — only where the
 * boxes stand is borrowed.
 *
 * ## What the SVG gives
 *
 * A flowchart render puts every node in `<g class="node" id="⟨render⟩-flowchart-⟨id⟩-⟨n⟩">`
 * with `transform="translate(cx,cy)"` — the **centre** of the box — and a
 * `getBBox()` that is centred on the origin, so the top-left corner is
 * `translate + bbox`. Nodes are siblings under `g.nodes` even when they are
 * inside a subgraph, and their coordinates are absolute; clusters are
 * siblings under `g.clusters`, with no transform and an absolute bbox. That
 * is why child coordinates are converted to parent-relative here: React Flow
 * (and the stored comment) wants group children relative to their group.
 *
 * Only flowcharts are read for now. Other families put their geometry in
 * different shapes, and guessing at them would be worse than the ELK fallback.
 *
 * ## What the SVG gives, for edges
 *
 * A connection is `<path data-id="L_⟨source⟩_⟨target⟩_⟨n⟩">` under
 * `g.edgePaths`, drawn as a rounded polyline through the points its layout
 * chose — where it turns, which is the whole of what the canvas needs to
 * draw the same line. The corners come out of the path data (see
 * `edgePath.ts`); the identity comes from the `data-id`, split against the
 * node ids this document actually has, and matched to the model's edge by
 * pair and document order, because Mermaid's counter for a pair is not the
 * model's (it skips a number). Anything unreadable leaves that one edge to
 * route itself; the nodes are the part that must not fail.
 */
import { renderWithMermaid } from "./mermaidRender";
import { edgeCorners } from "./edgePath";
import type { Point } from "../routing";
import type { PositionMap } from "./positions";

/** One node the caller wants a position for. */
export interface LayoutNode {
  id: string;
  parentId?: string;
}

/** One edge the caller may want corners for. */
export interface LayoutEdge {
  id: string;
  source: string;
  target: string;
}

/** Mermaid's box for the diagram, and the corners it turned each line through. */
export interface LayoutResult {
  positions: PositionMap;
  /** Keyed by the model's edge id; absent where the path would not read. */
  edgePoints: Record<string, Point[]>;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Render ids must differ per call, or Mermaid reuses DOM ids. */
let renders = 0;

/** `translate(12,34)` or `translate(12 34)`; Mermaid writes the comma form. */
const TRANSLATE = /translate\(\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)/;

function translated(el: Element): { x: number; y: number } {
  const m = TRANSLATE.exec(el.getAttribute("transform") ?? "");
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
}

/**
 * An element's box in SVG user units, moved to where it is drawn.
 *
 * `getBBox()` is in the element's own coordinate system, which for a node
 * group means centred on its transform — so the two are added. A cluster has
 * no transform and its bbox is already absolute, which the same sum leaves
 * alone.
 */
function boxOf(el: Element): Box | null {
  const g = el as SVGGraphicsElement;
  let b: DOMRect;
  try {
    b = g.getBBox();
  } catch {
    // Detached or display:none — nothing to measure.
    return null;
  }
  if (b.width === 0 && b.height === 0) return null;
  const t = translated(el);
  return { x: b.x + t.x, y: b.y + t.y, w: b.width, h: b.height };
}

/**
 * Draw `code` once and read every requested node's box — and every readable
 * edge's corners — back.
 *
 * The SVG is mounted off-screen (hidden, not `display:none` — a box that is
 * not laid out has no geometry) and removed again before returning. Nodes the
 * caller did not ask for are ignored: Mermaid adds nothing of its own to this
 * list today, but a future renderer might, and a stray entry would land in the
 * positions comment.
 *
 * Missing ids are simply absent from the result — the caller cascades them as
 * it already does for nodes a stored layout does not mention.
 */
export async function mermaidLayout(
  code: string,
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[] = [],
): Promise<LayoutResult> {
  const renderId = `mermaid-layout-${++renders}`;
  const { svg } = await renderWithMermaid(renderId, code);

  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;left:-100000px;top:0;width:4000px;height:4000px;visibility:hidden;pointer-events:none";
  host.innerHTML = svg;
  document.body.appendChild(host);
  try {
    const root = host.querySelector("svg");
    if (!root) return { positions: {}, edgePoints: {} };

    const nodePrefix = `${renderId}-flowchart-`;
    const boxes = new Map<string, Box>();
    for (const el of root.querySelectorAll("g.node")) {
      const domId = el.getAttribute("id") ?? "";
      if (!domId.startsWith(nodePrefix)) continue;
      const id = domId.slice(nodePrefix.length).replace(/-\d+$/, "");
      const box = boxOf(el);
      if (box && !boxes.has(id)) boxes.set(id, box);
    }

    const clusterPrefix = `${renderId}-`;
    for (const el of root.querySelectorAll("g.cluster")) {
      const domId = el.getAttribute("id") ?? "";
      if (!domId.startsWith(clusterPrefix)) continue;
      const id = domId.slice(clusterPrefix.length);
      const box = boxOf(el);
      if (box && !boxes.has(id)) boxes.set(id, box);
    }

    /** Where a coordinate system starts, for turning absolute into relative. */
    const originOf = (id: string | undefined) => {
      const b = id === undefined ? undefined : boxes.get(id);
      return b ? { x: b.x, y: b.y } : { x: 0, y: 0 };
    };

    const positions: PositionMap = {};
    for (const n of nodes) {
      const b = boxes.get(n.id);
      if (!b) continue;
      const origin = originOf(n.parentId);
      positions[n.id] = {
        x: b.x - origin.x,
        y: b.y - origin.y,
        w: b.w,
        h: b.h,
      };
    }
    return { positions, edgePoints: readEdgePoints(root, nodes, edges) };
  } finally {
    host.remove();
  }
}

/**
 * Each model edge's corners, as Mermaid drew them.
 *
 * The `data-id` is `L_⟨source⟩_⟨target⟩_⟨n⟩`, which only splits back into two
 * names when the node ids are known — a source may itself contain an
 * underscore, so every split that lands on two real nodes of this document and
 * one of its real edges is a candidate, and more than one candidate is no
 * answer at all. The trailing number counts within the pair but skips one
 * (Mermaid's second `A → B` is `_2`), so edges are matched by document order
 * within the pair rather than by that number.
 */
function readEdgePoints(
  root: Element,
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Record<string, Point[]> {
  const out: Record<string, Point[]> = {};
  if (edges.length === 0) return out;
  const known = new Set(nodes.map((n) => n.id));
  const model = new Map<string, LayoutEdge[]>();
  for (const e of edges) {
    const pair = `${e.source}>${e.target}`;
    model.set(pair, [...(model.get(pair) ?? []), e]);
  }
  /** Mermaid's paths per pair, with the number they claim, for ordering. */
  const drawn = new Map<string, Array<{ n: number; corners: Point[] }>>();

  for (const el of root.querySelectorAll("g.edgePaths path")) {
    const id = el.getAttribute("data-id") ?? "";
    const match = /^L_(.+)_(\d+)$/.exec(id);
    if (!match) continue;
    const rest = match[1];
    let source: string | undefined;
    let target: string | undefined;
    let splits = 0;
    for (let i = rest.indexOf("_"); i >= 0; i = rest.indexOf("_", i + 1)) {
      const a = rest.slice(0, i);
      const b = rest.slice(i + 1);
      if (a === b || !known.has(a) || !known.has(b)) continue;
      if (!model.has(`${a}>${b}`)) continue;
      source = a;
      target = b;
      splits++;
    }
    if (splits !== 1 || !source || !target) continue;
    const corners = edgeCorners(el.getAttribute("d") ?? "");
    if (corners === null) continue;
    const pair = `${source}>${target}`;
    drawn.set(pair, [...(drawn.get(pair) ?? []), { n: Number(match[2]), corners }]);
  }

  for (const [pair, list] of drawn) {
    const targets = model.get(pair);
    if (!targets) continue;
    list.sort((a, b) => a.n - b.n);
    for (let i = 0; i < Math.min(targets.length, list.length); i++) {
      if (list[i].corners.length > 0) out[targets[i].id] = list[i].corners;
    }
  }
  return out;
}
