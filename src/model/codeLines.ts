/**
 * Which source lines belong to what the canvas has selected.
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
 * Nothing is cached, because nothing can be: a drag or a rename rewrites the
 * document, and a line number held across that would point somewhere else.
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
  return new RegExp(
    `(?<![A-Za-z0-9_$])${escapeRe(id)}(?![A-Za-z0-9_$])`,
  ).test(text);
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
