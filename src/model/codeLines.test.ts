import { describe, expect, it } from "vitest";
import { codeLinesForSelection } from "./codeLines";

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
    const code = "flowchart TD\n    A[\"Start\"]\n    B[\"End\"]\n    A --> B\n";
    expect(codeLinesForSelection(code, [], [e("A", "B")])).toEqual([3]);
  });

  it("finds each node's own statement line", () => {
    const code = "flowchart TD\n    A[\"Start\"]\n    B[\"End\"]\n    A --> B\n";
    expect(codeLinesForSelection(code, [n("A")], [])).toEqual([1]);
    expect(codeLinesForSelection(code, [n("B")], [])).toEqual([2]);
  });

  it("falls back to the introducing line when a node has no statement of its own", () => {
    // `N` is only ever named inside the edge that introduces it.
    const code = "flowchart TD\n    A --> N[\"Late\"]\n";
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
    const code =
      "flowchart TD\n    endpoint[\"E\"]\n    end_[\"F\"]\n    endpoint --> end_\n";
    expect(codeLinesForSelection(code, [], [e("endpoint", "end_")])).toEqual([3]);
    expect(codeLinesForSelection(code, [n("end_")], [])).toEqual([2]);
  });

  it("ignores comment and metadata lines", () => {
    const code =
      "flowchart TD\n    A --> B\n    %% graph:positions {\"A\":{\"x\":1,\"y\":2},\"B\":{\"x\":3,\"y\":4}}\n";
    expect(codeLinesForSelection(code, [], [e("A", "B")])).toEqual([1]);
  });

  it("does not match an id quoted inside another node's label", () => {
    const code = "flowchart TD\n    B[\"A\"]\n    B --> C[\"C\"]\n";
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
      "flowchart TD\n    subgraph g1[\"Group\"]\n        A[\"A\"]\n    end\n    A --> B[\"B\"]\n";
    expect(codeLinesForSelection(code, [n("g1")], [])).toEqual([1]);
  });

  it("returns nothing for an empty selection or an unlocatable element", () => {
    const code = "flowchart TD\n    A --> B\n";
    expect(codeLinesForSelection(code, [], [])).toEqual([]);
    expect(codeLinesForSelection(code, [], [e("A", "missing")])).toEqual([]);
    expect(codeLinesForSelection(code, [n("missing")], [])).toEqual([]);
  });

  it("combines several selected elements, sorted and deduplicated", () => {
    const code = "flowchart TD\n    A[\"A\"]\n    B[\"B\"]\n    A --> B\n    B --> A\n";
    // Both `A --> B` and `B --> A` carry the pair, so an unlabelled edge
    // lights up both.
    expect(codeLinesForSelection(code, [n("B"), n("A")], [e("B", "A")])).toEqual([
      1, 2, 3, 4,
    ]);
    // Two identical edges — parallel selections of one line — deduplicate.
    expect(codeLinesForSelection(code, [], [e("A", "B"), e("A", "B")])).toEqual([3, 4]);
  });
});
