/**
 * Which source lines belong to what the canvas has selected, and which
 * elements a line of source belongs to.
 *
 * The highlight from canvas to code needs the answer to "this edge is the
 * user's click — where does it live in the text?". No parser records it: the
 * diagram is re-derived from the text on every edit, so the answer is
 * recomputed here on demand, the same way `patchPositions` and friends find
 * the line they rewrite. Statement lines are matched by identifier — a node
 * id on its own boundaries, quoted labels stripped first, comment and
 * metadata lines skipped — which works across every kind: a flowchart edge
 * reads `A -->|label| B`, a sequence one `Alice->>Bob: Hi`, an ER one
 * `CUSTOMER ||--o{ ORDER : places`.
 *
 * The other direction — a caret in the editor, which element is it standing
 * in? — reads the same rules backwards, so both views agree about where a
 * thing is written.
 *
 * Nothing is carried across edits, because nothing can be: a drag or a rename
 * rewrites the document, and a line number held across that would point
 * somewhere else.
 */

/** The part of a canvas node the mapping needs. */
export interface SelectedNode {
  id: string;
}

/** The part of a canvas edge the mapping needs. */
export interface SelectedEdge {
  source: string;
  target: string;
  data?: { label?: unknown };
}

/* An identifier may contain all of these; anything else is a boundary. The
 * hyphen is left out despite being legal in ids: sequence and arrowless
 * syntax writes `Alice->>Bob` with no spaces, and there the hyphen is the
 * connector. An id like `a-b` still finds its lines — the boundary around
 * the whole id is what the regex checks. */
const WORD_CHAR = /[A-Za-z0-9_$]/;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whether `id` appears as a whole identifier in `text` — not as a substring
 * of a longer one, so `end_` is found in `A --> end_` but `end` is not found
 * in `endpoint`.
 */
function hasIdentifier(text: string, id: string): boolean {
  if (!id) return false;
  return new RegExp(`(?<![A-Za-z0-9_$])${escapeRe(id)}(?![A-Za-z0-9_$])`).test(text);
}

/** The line's text with quoted labels removed — an id inside quotes is
 *  somebody's label, not this element. */
function strippedOf(line: string): string {
  return line.replace(/"[^"]*"/g, "");
}

/** Lines a statement could live on: not blank, not a `%%` comment (the
 *  metadata lines are comments, and their JSON is full of node ids). */
function statementLines(code: string): Array<{ index: number; text: string }> {
  const out: Array<{ index: number; text: string }> = [];
  code.split("\n").forEach((text, index) => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("%%")) return;
    out.push({ index, text });
  });
  return out;
}

/** The line a node is named on: its own statement when it has one (the line
 *  it starts), else the line that introduces it mid-statement. */
function nodeLine(lines: Array<{ index: number; text: string }>, id: string): number {
  for (const { index, text } of lines) {
    const stripped = strippedOf(text).trimStart();
    if (stripped.startsWith(id) && !WORD_CHAR.test(stripped[id.length] ?? "")) {
      return index;
    }
  }
  for (const { index, text } of lines) {
    if (hasIdentifier(strippedOf(text), id)) return index;
  }
  return -1;
}

/**
 * The lines an edge is written on. A pair can be written several times —
 * parallel edges differ only by label — so when the edge carries a label
 * the lines speaking it win, and an edge whose label lives only in a
 * metadata comment still finds its pair's lines. Every match is returned:
 * identical `A --> B` lines are indistinguishable in the text, so all of
 * them light up.
 */
function edgeLines(
  lines: Array<{ index: number; text: string }>,
  edge: SelectedEdge,
): number[] {
  const both = lines.filter(
    ({ text }) =>
      hasIdentifier(strippedOf(text), edge.source) &&
      hasIdentifier(strippedOf(text), edge.target),
  );
  if (both.length === 0) return [];
  const label = edge.data?.label;
  if (typeof label === "string" && label.trim()) {
    const labelled = both.filter(({ text }) => text.includes(label));
    if (labelled.length > 0) return labelled.map(({ index }) => index);
  }
  return both.map(({ index }) => index);
}

/**
 * The 0-based line numbers of the selected elements' statements, sorted and
 * deduplicated. Elements the text no longer mentions contribute nothing —
 * the selection is carried across edits it outlives, and the code side must
 * not highlight a line that stopped being the element's.
 */
export function codeLinesForSelection(
  code: string,
  nodes: readonly SelectedNode[],
  edges: readonly SelectedEdge[],
): number[] {
  const lines = statementLines(code);
  const found = new Set<number>();
  for (const node of nodes) {
    const line = nodeLine(lines, node.id);
    if (line >= 0) found.add(line);
  }
  for (const edge of edges) {
    for (const line of edgeLines(lines, edge)) found.add(line);
  }
  return [...found].sort((a, b) => a - b);
}

/** The part of a canvas edge the inverse mapping needs. */
export interface LineEdge extends SelectedEdge {
  /** The edge's identity, so the canvas can select it. */
  id: string;
}

/** What one statement line writes. */
export interface LineElements {
  nodes: string[];
  edges: string[];
}

const NO_ELEMENTS: LineElements = { nodes: [], edges: [] };

/** One literal search hit in the source, as offsets into the document. */
export interface SearchMatch {
  from: number;
  to: number;
}

/** The canvas elements the code search's hits stand for. */
export interface SearchElements {
  /** Elements written on any line a match falls on. */
  nodes: string[];
  edges: string[];
  /** Elements written on the current match's line. */
  currentNodes: string[];
  currentEdges: string[];
}

/** Offsets where each line of `code` begins, for turning a match into a line. */
function lineStarts(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** The 0-based line holding `offset`, by binary search over the starts. */
function lineAtOffset(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The canvas elements the code search's matches correspond to.
 *
 * Every match is placed on its source line and asked what that line writes,
 * through the same backward mapping a caret uses — so a hit on a node's
 * declaration lights that box, a hit on `A --> B` lights that connection, and
 * a hit on a header, comment or metadata line lights nothing. The current
 * match is returned apart from the rest so the canvas can pick it out the way
 * the editor's own match ring does.
 */
export function elementsForMatches(
  code: string,
  matches: ReadonlyArray<SearchMatch>,
  current: number,
  nodes: readonly SelectedNode[],
  edges: readonly LineEdge[],
): SearchElements {
  if (matches.length === 0) {
    return { nodes: [], edges: [], currentNodes: [], currentEdges: [] };
  }
  const starts = lineStarts(code);
  const active = Math.max(0, Math.min(current, matches.length - 1));
  const allNodes = new Set<string>();
  const allEdges = new Set<string>();
  const currentNodes = new Set<string>();
  const currentEdges = new Set<string>();
  matches.forEach((match, index) => {
    const found = elementsAtLine(code, lineAtOffset(starts, match.from), nodes, edges);
    for (const id of found.nodes) {
      allNodes.add(id);
      if (index === active) currentNodes.add(id);
    }
    for (const id of found.edges) {
      allEdges.add(id);
      if (index === active) currentEdges.add(id);
    }
  });
  return {
    nodes: [...allNodes],
    edges: [...allEdges],
    currentNodes: [...currentNodes],
    currentEdges: [...currentEdges],
  };
}

interface LineIndex {
  code: string;
  nodes: readonly SelectedNode[];
  edges: readonly LineEdge[];
  byLine: Map<number, LineElements>;
}

/**
 * The last index built. One editor has one document, and the index is only
 * stale when the text or the parsed elements are — a caret move keeps both,
 * and that is the case worth caching for: this runs on every arrow key.
 */
let cached: LineIndex | null = null;

/**
 * The nodes and connections written on one line — the inverse of
 * `codeLinesForSelection`.
 *
 * A node belongs to the line its own statement is on (or the line that first
 * names it, for a box that was never declared), a connection to the lines
 * carrying both of its ends, told apart by label when a pair is written
 * several times. Every element returned here also claims this line in the
 * other direction, so a caret never lights up a box whose own click would
 * highlight a different row.
 */
export function elementsAtLine(
  code: string,
  line: number,
  nodes: readonly SelectedNode[],
  edges: readonly LineEdge[],
): LineElements {
  if (cached?.code !== code || cached.nodes !== nodes || cached.edges !== edges) {
    cached = { code, nodes, edges, byLine: indexLines(code, nodes, edges) };
  }
  return cached.byLine.get(line) ?? NO_ELEMENTS;
}

/**
 * Walk the document once and group its elements by line.
 *
 * One combined pattern and one pass rather than every id against every line:
 * the document is re-indexed whenever the text changes, which is once per
 * keystroke, and the diagram may hold hundreds of elements.
 */
function indexLines(
  code: string,
  nodes: readonly SelectedNode[],
  edges: readonly LineEdge[],
): Map<number, LineElements> {
  const ids = new Set<string>();
  for (const node of nodes) if (node.id) ids.add(node.id);
  for (const edge of edges) {
    if (edge.source) ids.add(edge.source);
    if (edge.target) ids.add(edge.target);
  }
  if (ids.size === 0) return new Map();

  // Longest first: with `a` and `ab` both in the alternation, `ab` must be
  // the branch that gets the chance to match.
  const matcher = new RegExp(
    `(?<![A-Za-z0-9_$])(${[...ids]
      .sort((a, b) => b.length - a.length)
      .map(escapeRe)
      .join("|")})(?![A-Za-z0-9_$])`,
    "g",
  );

  /** The lines a node is declared on, and those that first name it — the two
   *  passes of `nodeLine`, recorded in one walk of the document. */
  const declared = new Map<string, number>();
  const firstSeen = new Map<string, number>();
  /** The ids each statement line names, kept for the connection pass. */
  const named = new Map<number, { text: string; ids: Set<string> }>();

  for (const { index, text } of statementLines(code)) {
    const stripped = strippedOf(text);
    matcher.lastIndex = 0;
    const present = new Set<string>();
    for (let match = matcher.exec(stripped); match; match = matcher.exec(stripped)) {
      present.add(match[1]);
      if (!firstSeen.has(match[1])) firstSeen.set(match[1], index);
    }
    if (present.size === 0) continue;
    const head = stripped.trimStart();
    for (const id of present) {
      if (!declared.has(id) && head.startsWith(id) && !WORD_CHAR.test(head[id.length] ?? "")) {
        declared.set(id, index);
      }
    }
    named.set(index, { text, ids: present });
  }

  // A pair may be written several times; the label is what tells the copies
  // apart, just as `edgeLines` reads it — so the edges are grouped by pair
  // and given the lines their own label wins on.
  const pairs = new Map<string, LineEdge[]>();
  for (const edge of edges) {
    if (!edge.source || !edge.target) continue;
    const key = `${edge.source}\u0000${edge.target}`;
    const group = pairs.get(key);
    if (group) group.push(edge);
    else pairs.set(key, [edge]);
  }

  const byLine = new Map<number, LineElements>();
  const add = (line: number, node?: string, edge?: string): void => {
    let elements = byLine.get(line);
    if (!elements) {
      elements = { nodes: [], edges: [] };
      byLine.set(line, elements);
    }
    if (node) elements.nodes.push(node);
    if (edge) elements.edges.push(edge);
  };

  for (const node of nodes) {
    const line = declared.get(node.id) ?? firstSeen.get(node.id);
    if (line !== undefined) add(line, node.id);
  }

  for (const group of pairs.values()) {
    const { source, target } = group[0];
    const both = [...named].filter(([, { ids: present }]) => {
      return present.has(source) && present.has(target);
    });
    for (const edge of group) {
      const label = edge.data?.label;
      const needle = typeof label === "string" && label.trim() !== "" ? label : "";
      // A label the text never carries — it may live in a metadata comment —
      // leaves the pair's lines as the only answer, as it does forwards.
      const labelled = needle ? both.filter(([, { text }]) => text.includes(needle)) : [];
      for (const [line] of labelled.length > 0 ? labelled : both) add(line, undefined, edge.id);
    }
  }

  return byLine;
}
