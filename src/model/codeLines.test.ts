import { describe, expect, it } from "vitest";
import { codeLinesForSelection, elementsAtLine } from "./codeLines";

/**
 * The mapping the canvas-to-code highlight stands on: given the document and
 * whatever is selected on the canvas, which source lines are those elements'
 * statements. Line numbers are 0-based, sorted and deduplicated; an element
 * the text no longer speaks of contributes nothing.
 */
type SelNode = { id: string };
type SelEdge = { source: string; target: string; data?: { label?: unknown } };

const n = (id: string): SelNode => ({ id });
const e = (source: string, target: string, label = ""): SelEdge => ({
  source,
  target,
  data: { label },
});

describe("codeLinesForSelection", () => {
  it("finds an edge's own statement line", () => {
    const code = 'flowchart TD\n    A["Start"]\n    B["End"]\n    A --> B\n';
    expect(codeLinesForSelection(code, [], [e("A", "B")])).toEqual([3]);
  });

  it("finds each node's own statement line", () => {
    const code = 'flowchart TD\n    A["Start"]\n    B["End"]\n    A --> B\n';
    expect(codeLinesForSelection(code, [n("A")], [])).toEqual([1]);
    expect(codeLinesForSelection(code, [n("B")], [])).toEqual([2]);
  });

  it("falls back to the introducing line when a node has no statement of its own", () => {
    // `N` is only ever named inside the edge that introduces it.
    const code = 'flowchart TD\n    A --> N["Late"]\n';
    expect(codeLinesForSelection(code, [n("N")], [])).toEqual([1]);
  });

  it("picks the labelled line when parallel edges share a pair", () => {
    const code = "flowchart TD\n    A -->|yes| B\n    A -->|no| B\n";
    expect(codeLinesForSelection(code, [], [e("A", "B", "no")])).toEqual([2]);
    // A label the text no longer carries (it lives in a metadata comment)
    // still finds the pair's lines rather than nothing.
    expect(codeLinesForSelection(code, [], [e("A", "B", "gone")])).toEqual([1, 2]);
  });

  it("matches whole identifiers, not substrings", () => {
    const code = 'flowchart TD\n    endpoint["E"]\n    end_["F"]\n    endpoint --> end_\n';
    expect(codeLinesForSelection(code, [], [e("endpoint", "end_")])).toEqual([3]);
    expect(codeLinesForSelection(code, [n("end_")], [])).toEqual([2]);
  });

  it("ignores comment and metadata lines", () => {
    const code =
      'flowchart TD\n    A --> B\n    %% graph:positions {"A":{"x":1,"y":2},"B":{"x":3,"y":4}}\n';
    expect(codeLinesForSelection(code, [], [e("A", "B")])).toEqual([1]);
  });

  it("does not match an id quoted inside another node's label", () => {
    const code = 'flowchart TD\n    B["A"]\n    B --> C["C"]\n';
    expect(codeLinesForSelection(code, [], [e("B", "C")])).toEqual([2]);
    expect(codeLinesForSelection(code, [], [e("A", "B")])).toEqual([]);
  });

  it("covers kinds that name endpoints without arrows", () => {
    // Sequence edges read `Alice->>Bob: Hi`; requirement edges read
    // `r1 - contains -> r2`. Both carry both endpoints on one line.
    const seq = "sequenceDiagram\n    Alice->>Bob: Hi\n";
    expect(codeLinesForSelection(seq, [], [e("Alice", "Bob", "Hi")])).toEqual([1]);

    const er = "erDiagram\n    CUSTOMER ||--o{ ORDER : places\n";
    expect(codeLinesForSelection(er, [], [e("CUSTOMER", "ORDER", "places")])).toEqual([1]);
  });

  it("finds a group node's subgraph line", () => {
    const code =
      'flowchart TD\n    subgraph g1["Group"]\n        A["A"]\n    end\n    A --> B["B"]\n';
    expect(codeLinesForSelection(code, [n("g1")], [])).toEqual([1]);
  });

  it("returns nothing for an empty selection or an unlocatable element", () => {
    const code = "flowchart TD\n    A --> B\n";
    expect(codeLinesForSelection(code, [], [])).toEqual([]);
    expect(codeLinesForSelection(code, [], [e("A", "missing")])).toEqual([]);
    expect(codeLinesForSelection(code, [n("missing")], [])).toEqual([]);
  });

  it("combines several selected elements, sorted and deduplicated", () => {
    const code = 'flowchart TD\n    A["A"]\n    B["B"]\n    A --> B\n    B --> A\n';
    // Both `A --> B` and `B --> A` carry the pair, so an unlabelled edge
    // lights up both.
    expect(codeLinesForSelection(code, [n("B"), n("A")], [e("B", "A")])).toEqual([1, 2, 3, 4]);
    // Two identical edges — parallel selections of one line — deduplicate.
    expect(codeLinesForSelection(code, [], [e("A", "B"), e("A", "B")])).toEqual([3, 4]);
  });
});

/**
 * The other direction: a caret on a line asks which elements that line
 * writes. The rules are the same ones read backwards, so a returned element
 * must also claim the line when its own lines are asked for.
 */
type IdEdge = { id: string; source: string; target: string; data?: { label?: unknown } };

const le = (id: string, source: string, target: string, label = ""): IdEdge => ({
  id,
  source,
  target,
  data: { label },
});

describe("elementsAtLine", () => {
  const nodes = [n("A"), n("B")];
  const edges = [le("e0_A_B", "A", "B")];
  const code = 'flowchart TD\n    A["Start"]\n    B["End"]\n    A --> B\n';

  it("names the node a declaration line writes", () => {
    expect(elementsAtLine(code, 1, nodes, edges)).toEqual({ nodes: ["A"], edges: [] });
    expect(elementsAtLine(code, 2, nodes, edges)).toEqual({ nodes: ["B"], edges: [] });
  });

  it("names the connection a statement line writes", () => {
    expect(elementsAtLine(code, 3, nodes, edges)).toEqual({ nodes: [], edges: ["e0_A_B"] });
  });

  it("has nothing for a header, a blank line or a metadata comment", () => {
    const doc = 'flowchart TD\n\n    A --> B\n    %% graph:positions {"A":{},"B":{}}\n';
    for (const line of [0, 1, 3]) {
      expect(elementsAtLine(doc, line, nodes, edges)).toEqual({ nodes: [], edges: [] });
    }
  });

  it("falls back to the line that introduces an undeclared node", () => {
    const doc = 'flowchart TD\n    A --> N["Late"]\n';
    expect(elementsAtLine(doc, 1, [n("A"), n("N")], [le("e", "A", "N")])).toEqual({
      nodes: ["A", "N"],
      edges: ["e"],
    });
  });

  it("tells parallel connections apart by label", () => {
    const doc = "flowchart TD\n    A -->|yes| B\n    A -->|no| B\n";
    const pair = [le("e1", "A", "B", "yes"), le("e2", "A", "B", "no")];
    expect(elementsAtLine(doc, 1, nodes, pair).edges).toEqual(["e1"]);
    expect(elementsAtLine(doc, 2, nodes, pair).edges).toEqual(["e2"]);
  });

  it("keeps a label that only lives in a metadata comment on the pair's lines", () => {
    const doc = "flowchart TD\n    A --> B\n    %% graph:edges {}\n";
    const gone = [le("e", "A", "B", "gone")];
    expect(elementsAtLine(doc, 1, nodes, gone).edges).toEqual(["e"]);
  });

  it("reads kinds whose statements are not `A --> B`", () => {
    const seq = "sequenceDiagram\n    Alice->>Bob: Hi\n";
    expect(
      elementsAtLine(seq, 1, [n("Alice"), n("Bob")], [le("m", "Alice", "Bob", "Hi")]),
    ).toEqual({ nodes: ["Alice", "Bob"], edges: ["m"] });

    const er = "erDiagram\n    CUSTOMER ||--o{ ORDER : places\n";
    expect(
      elementsAtLine(
        er,
        1,
        [n("CUSTOMER"), n("ORDER")],
        [le("r", "CUSTOMER", "ORDER", "places")],
      ),
    ).toEqual({ nodes: ["CUSTOMER", "ORDER"], edges: ["r"] });
  });

  it("does not read an id out of another node's quoted label", () => {
    const doc = 'flowchart TD\n    B["A"]\n    B --> C["C"]\n';
    expect(elementsAtLine(doc, 1, [n("A"), n("B"), n("C")], [le("e", "B", "C")]).nodes).toEqual(
      ["B"],
    );
  });

  it("agrees with the forward mapping on every line of every kind", () => {
    const docs: Array<[string, SelNode[], IdEdge[]]> = [
      [
        'flowchart TD\n    A["Start"]\n    B["End"]\n    A --> B\n    B -->|back| A\n',
        [n("A"), n("B")],
        [le("e1", "A", "B"), le("e2", "B", "A", "back")],
      ],
      [
        "sequenceDiagram\n    participant Alice\n    Alice->>Bob: Hi\n    Bob-->>Alice: Ok\n",
        [n("Alice"), n("Bob")],
        [le("m1", "Alice", "Bob", "Hi"), le("m2", "Bob", "Alice", "Ok")],
      ],
      [
        "erDiagram\n    CUSTOMER ||--o{ ORDER : places\n",
        [n("CUSTOMER"), n("ORDER")],
        [le("r1", "CUSTOMER", "ORDER", "places")],
      ],
      [
        'flowchart TD\n    subgraph g1["Group"]\n        A["A"]\n    end\n    A --> B["B"]\n',
        [n("g1"), n("A"), n("B")],
        [le("e", "A", "B")],
      ],
    ];

    for (const [doc, ns, es] of docs) {
      for (let line = 0; line < doc.split("\n").length; line++) {
        const found = elementsAtLine(doc, line, ns, es);
        for (const id of found.nodes) {
          const forward = codeLinesForSelection(doc, [{ id }], []);
          expect(forward, `node ${id} on line ${line}`).toContain(line);
        }
        for (const id of found.edges) {
          const edge = es.find((x) => x.id === id);
          expect(edge, `edge ${id} exists`).toBeDefined();
          const forward = codeLinesForSelection(doc, [], [edge!]);
          expect(forward, `edge ${id} on line ${line}`).toContain(line);
        }
      }
    }
  });
});
