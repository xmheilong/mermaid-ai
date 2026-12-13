/**
 * Where the boxes go when the code is the only author.
 *
 * A document that carries no `%% graph:positions` comment has not been
 * arranged by anyone yet, so its geometry is *derived*: whatever the engine
 * that owns the picture would do. Two engines can own it, and the order
 * matters:
 *
 *   - **Mermaid first**, in a browser. Its layout is the one the preview
 *     shows, so the canvas and the preview agree box for box, spacing for
 *     spacing — and every box gets the size its own label asks for, which the
 *     fixed 160×54 default never did.
 *   - **ELK second**, for everything the first cannot serve: no DOM (headless
 *     renders, jsdom under Vitest), diagram families whose SVG geometry is not
 *     read yet, a render that throws, or one that does not cover every node.
 *
 * Falling back is not a compromise in intent — it is the arrangement the
 * editor has always used, deterministic, so the same file lands in the same
 * place every time.
 *
 * Nothing here touches the document. The positions these produce are discarded
 * the moment the user edits the canvas (that is when `%% graph:positions` is
 * written, from the nodes as they then stand). While the code stays the only
 * author, every parse asks again.
 */
import type { AnyNode, DiagramKind, Direction, FlowEdge } from "../model/types";
import type { PositionMap } from "../model/positions";
import type { Point } from "../routing";
import { autoLayout } from "./autoLayout";

export interface DerivedPositions {
  positions: PositionMap;
  /**
   * The corners Mermaid turned each connection through, keyed by edge id.
   *
   * Derived like the positions and held to the same rule: nothing here is
   * written to the document. They ride along until the user edits the canvas,
   * which is when `%% graph:waypoints` is written from the edges as they then
   * stand — the same moment the positions are.
   */
  edgePoints?: Record<string, Point[]>;
  /** Which arrangement produced them — `mermaid`, or ELK's winner. */
  arranged: string;
}

/**
 * Whether this DOM can measure an SVG.
 *
 * jsdom — every unit test — has no `getBBox`, and asking for it would be the
 * one thing that turns "the layout is a little different" into "the renderer
 * throws". The check is the capability itself rather than a guess at the
 * environment, so a browser with a stripped-down DOM also falls back instead
 * of failing.
 */
function canMeasureSvg(): boolean {
  if (typeof document === "undefined") return false;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  return typeof (svg as unknown as SVGGraphicsElement).getBBox === "function";
}

/**
 * Every node has a position.
 *
 * A partial result is worse than none: the missing nodes would cascade off to
 * the side of a layout that is otherwise Mermaid's, and the picture would be
 * neither. So a render that did not account for each node loses to ELK.
 */
function covers(nodes: readonly AnyNode[], positions: PositionMap): boolean {
  return nodes.every((n) => positions[n.id] !== undefined);
}

export async function derivePositions(
  code: string,
  nodes: AnyNode[],
  edges: FlowEdge[],
  direction: Direction,
  kind: DiagramKind,
): Promise<DerivedPositions> {
  // Only flowcharts so far: their SVG puts every node's box where it can be
  // read back. Other families would silently return nothing, which is why the
  // kind is checked here rather than left to the extractor.
  if (kind === "flowchart" && canMeasureSvg()) {
    try {
      // Imported here rather than at the top: `mermaidLayout` brings Mermaid's
      // renderer, and this module sits on the editor's start-up path. The
      // renderer belongs in the preview's chunk, not the main one.
      const { mermaidLayout } = await import("../model/mermaidLayout");
      const read = await mermaidLayout(
        code,
        nodes,
        edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
      );
      if (covers(nodes, read.positions)) {
        return { positions: read.positions, edgePoints: read.edgePoints, arranged: "mermaid" };
      }
    } catch (err) {
      console.warn("Mermaid layout unavailable; falling back to ELK.", err);
    }
  }
  const laid = await autoLayout(nodes, edges, direction);
  return { positions: laid.positions, arranged: laid.arranged };
}

/**
 * The derived corners, put onto the edges that have none.
 *
 * An edge the document already routes — corners in `%% graph:waypoints`, a
 * hand dropped there — keeps them: the file is more specific than anything
 * read off a render, and this runs after the stored looks are back on.
 */
export function withDerivedPoints(
  edges: FlowEdge[],
  points: Record<string, Point[]> | undefined,
): FlowEdge[] {
  if (!points) return edges;
  return edges.map((e) => {
    const corners = points[e.id];
    if (!corners?.length || e.data?.points?.length) return e;
    return { ...e, data: { ...(e.data ?? { label: "" }), points: corners } };
  });
}
