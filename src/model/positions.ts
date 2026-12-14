/**
 * Node positions are stored inside the mermaid text as a single trailing
 * comment line, e.g.
 *
 *   %% graph:positions {"a":{"x":0,"y":0},"g1":{"x":10,"y":10,"w":300,"h":200}}
 *
 * Mermaid (and every renderer/LLM) ignores %% comments, so the file stays a
 * valid, standard mermaid diagram while manual layout survives round-trips.
 * Child node coordinates are relative to their group, matching React Flow's
 * parent-relative positioning.
 *
 * A corner is not on its own an arrangement. The canvas derives a layout from
 * the code whenever it can, and a derived one is never written down; so a
 * positions comment only means something when the person who saved it is the
 * one who placed the boxes. That is what the `%% graph:arranged` marker beside
 * it records, and a comment without the marker is read as the residue of a
 * layout an older editor derived — see `storedLayout` in `../graph.ts`.
 */

export interface StoredPosition {
  x: number;
  y: number;
  w?: number;
  h?: number;
}

export type PositionMap = Record<string, StoredPosition>;

const LINE_RE = /^\s*%%\s*graph:positions\s+(\{.*\})\s*$/m;

/** The line `patchArranged` writes; kept in one place, importers write it too. */
export const ARRANGED_LINE = "%% graph:arranged";
const ARRANGED_RE = /^[ \t]*%%[ \t]*graph:arranged[ \t]*$/m;

/**
 * Whether a person arranged this diagram.
 *
 * The canvas derives a layout from the code whenever it can, and that
 * arrangement is not the user's — so it is never written down. A positions
 * comment on its own therefore says nothing about who placed the boxes: it can
 * be the residue of a derived layout the editor used to save, or of a layout
 * that was real for an older size model. This marker is what separates the
 * two, written only by an arrangement the user made, and read by
 * `storedLayout` in `../graph.ts` before any corner is trusted.
 */
export function isArranged(code: string): boolean {
  return ARRANGED_RE.test(code);
}

/** Add or remove the marker, keeping the document valid Mermaid either way. */
export function patchArranged(code: string, arranged: boolean): string {
  if (!arranged) {
    if (!ARRANGED_RE.test(code)) return code;
    return code
      .replace(ARRANGED_RE, "")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\n+$/, "\n");
  }
  if (ARRANGED_RE.test(code)) return code;
  // Directly under the last comment line, never after a blank one: the editor
  // folds a *contiguous* run of `%% graph:` lines into one placeholder, and a
  // blank line would make the marker its own section. After the diagram
  // itself, the usual blank line separates the document from its metadata.
  const trimmed = code.replace(/\n+$/, "");
  const afterMeta = /%%\s*graph:[A-Za-z]+[^\n]*$/.test(trimmed);
  return `${trimmed}${afterMeta ? "\n" : "\n\n"}${ARRANGED_LINE}\n`;
}

export function readPositions(code: string): PositionMap | null {
  const m = code.match(LINE_RE);
  if (!m) return null;
  try {
    const raw = JSON.parse(m[1]) as Record<string, unknown>;
    const out: PositionMap = {};
    for (const [id, v] of Object.entries(raw)) {
      if (
        v !== null &&
        typeof v === "object" &&
        typeof (v as StoredPosition).x === "number" &&
        typeof (v as StoredPosition).y === "number"
      ) {
        out[id] = v as StoredPosition;
      }
    }
    return out;
  } catch {
    return null;
  }
}

export function stripPositions(code: string): string {
  return code.replace(LINE_RE, "").replace(/\n+$/, "\n");
}

export function positionsLine(positions: PositionMap): string {
  const rounded: PositionMap = {};
  for (const [id, p] of Object.entries(positions)) {
    rounded[id] = {
      x: Math.round(p.x),
      y: Math.round(p.y),
      ...(p.w !== undefined ? { w: Math.round(p.w) } : {}),
      ...(p.h !== undefined ? { h: Math.round(p.h) } : {}),
    };
  }
  return `%% graph:positions ${JSON.stringify(rounded)}`;
}

/**
 * Replace, add or remove the positions line in an existing mermaid document.
 *
 * An empty map removes it, as `patchWaypoints` does: a document whose picture
 * nobody has arranged should carry no arrangement at all, so the next parse
 * asks Mermaid where the boxes go instead of being pinned to a layout the
 * file merely kept from an earlier pass.
 */
export function patchPositions(code: string, positions: PositionMap): string {
  if (Object.keys(positions).length === 0) {
    return patchArranged(stripPositions(code), false);
  }
  const line = positionsLine(positions);
  if (LINE_RE.test(code)) return code.replace(LINE_RE, line);
  // Above the marker, so the two lines read as one statement: where the boxes
  // are, and that a person put them there.
  if (ARRANGED_RE.test(code)) return code.replace(ARRANGED_RE, `${line}\n${ARRANGED_LINE}`);
  return `${code.replace(/\n+$/, "")}\n\n${line}\n`;
}

/**
 * When a rewrite (typically by an LLM) drops the positions line, carry over
 * the old document's positions for nodes that still exist, so manual layout
 * survives structural edits. A rewrite that brings its own positions wins.
 */
export function carryOverPositions(
  oldCode: string,
  newCode: string,
  currentIds: Iterable<string>,
): string {
  if (readPositions(newCode)) return newCode;
  const old = readPositions(oldCode);
  if (!old) return newCode;
  const kept: PositionMap = {};
  for (const id of currentIds) {
    if (old[id]) kept[id] = old[id];
  }
  if (Object.keys(kept).length === 0) return newCode;
  // The marker is part of the arrangement: without it the corners mean
  // nothing to the canvas and would be read as residue.
  return patchArranged(patchPositions(newCode, kept), true);
}
