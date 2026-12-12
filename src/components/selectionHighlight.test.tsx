import { beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { useGraphStore } from "../store";
import { CodePanel } from "./CodePanel";
import type { AnyNode, FlowEdge } from "../model/types";

// jsdom's Range cannot report geometry, and CodeMirror measures with it on
// every repaint — see `codeHighlightField.test.ts`.
beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
  }
});

const code = "flowchart TD\n    A[\"Start\"]\n    B[\"End\"]\n    A --> B\n    B --> A\n";

function node(id: string, selected: boolean): AnyNode {
  return {
    id,
    type: "shape",
    position: { x: 0, y: 0 },
    data: { label: id, shape: "rectangle" },
    selected,
  } as unknown as AnyNode;
}

function edge(id: string, source: string, target: string, selected: boolean): FlowEdge {
  return { id, source, target, data: { label: "" }, selected } as unknown as FlowEdge;
}

function loadState(nodes: AnyNode[], edges: FlowEdge[]) {
  useGraphStore.setState({ code, nodes, edges, parseError: null, warning: null });
}

/** The text of the row the highlight sits on, if there is one. */
function highlightedText(): string | null {
  const row = document.querySelector<HTMLElement>(".cm-selected-line");
  return row ? row.textContent?.trim() ?? null : null;
}

describe("the canvas selection's highlight in the code", () => {
  it("lights the connection's line when its edge is selected", async () => {
    loadState([node("A", false), node("B", false)], [edge("e0_A_B", "A", "B", true)]);
    render(<CodePanel />);
    try {
      await waitFor(() =>
        expect(highlightedText()).toBe("A --> B"),
      );
    } finally {
      cleanup();
    }
  });

  it("lights a node's own line when the node is selected", async () => {
    loadState([node("A", false), node("B", true)], [edge("e0_A_B", "A", "B", false)]);
    render(<CodePanel />);
    try {
      await waitFor(() => expect(highlightedText()).toBe("B[\"End\"]"));
    } finally {
      cleanup();
    }
  });

  it("takes the highlight away when the selection goes", async () => {
    loadState([node("A", false), node("B", false)], [edge("e0_A_B", "A", "B", true)]);
    render(<CodePanel />);
    try {
      await waitFor(() => expect(highlightedText()).not.toBeNull());
      // The selection is carried across edits it outlives — here it simply
      // goes, and the code must not keep pointing at anything.
      loadState([], []);
      await waitFor(() => expect(highlightedText()).toBeNull());
    } finally {
      cleanup();
    }
  });
});
