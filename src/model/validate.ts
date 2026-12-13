import { parseDiagram, type ParsedDiagram } from "./diagram";
import { carryOverPositions, readPositions } from "./positions";
import { carryOverWaypoints, waypointKeys } from "./waypoints";

/**
 * One place that answers "is this code drawable, and what does it become
 * once the file's existing layout is carried over?" — shared by the stdio
 * MCP server, and by the extension's bundled validator, so a write does the
 * same thing whichever transport asked for it.
 *
 * Needs mermaid, which needs a DOM at module-evaluation time: the stdio
 * server installs jsdom before importing this module, and the extension
 * runs the bundled copy under the jsdom it ships. Nothing here writes; the
 * caller does that with the code this returns.
 */
export interface DiagramStructure {
  kind: string;
  direction: string;
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  hasManualLayout: boolean;
}

export type Prepared =
  { ok: true; code: string; structure: DiagramStructure } | { ok: false; error: string };

function structureOf(parsed: ParsedDiagram, finalCode: string): DiagramStructure {
  return {
    kind: parsed.kind,
    direction: parsed.direction,
    nodes: parsed.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      parent: n.parentId,
      ...n.data,
      direction: undefined,
    })),
    edges: parsed.edges.map((e) => ({
      source: e.source,
      target: e.target,
      ...e.data,
    })),
    hasManualLayout: readPositions(finalCode) !== null,
  };
}

/**
 * Parse `code`; when `existing` is the file it will replace, carry that
 * file's manual layout over for the nodes and edges that still exist.
 * Failures come back as `{ ok: false, error }` — an answer, not a throw:
 * a rejected write is data to the caller.
 */
export async function prepareDiagram(code: string, existing: string | null): Promise<Prepared> {
  try {
    const parsed = await parseDiagram(code);
    let finalCode = code;
    if (existing !== null) {
      finalCode = carryOverPositions(
        existing,
        finalCode,
        parsed.nodes.map((n) => n.id),
      );
      finalCode = carryOverWaypoints(existing, finalCode, waypointKeys(parsed.edges).values());
    }
    return { ok: true, code: finalCode, structure: structureOf(parsed, finalCode) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
