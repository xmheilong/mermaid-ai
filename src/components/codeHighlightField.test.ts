import { beforeAll, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  applySelectionLines,
  selectionLinesField,
  setSelectionLines,
} from "./codeHighlightField";

const doc = "flowchart TD\n    A --> B\n    B --> C\n";

// jsdom's Range cannot report geometry, and CodeMirror measures with it on
// every repaint frame; without an answer the draw dies mid-measure and the
// highlight never reaches the DOM under test.
beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
  }
});

/** Which lines the field is lighting up, as 0-based indices. */
function highlighted(state: EditorState): number[] {
  const out: number[] = [];
  state.field(selectionLinesField).between(0, state.doc.length, (from) => {
    out.push(state.doc.lineAt(from).number - 1);
  });
  return out;
}

function withEffect(lines: readonly number[], text = doc): EditorState {
  const state = EditorState.create({ doc: text, extensions: [selectionLinesField] });
  return state.update({ effects: setSelectionLines.of(lines) }).state;
}

describe("the selection-line field", () => {
  it("highlights nothing until it is told otherwise", () => {
    const state = EditorState.create({ doc, extensions: [selectionLinesField] });
    expect(highlighted(state)).toEqual([]);
  });

  it("highlights the lines an effect names", () => {
    expect(highlighted(withEffect([1]))).toEqual([1]);
    expect(highlighted(withEffect([0, 2]))).toEqual([0, 2]);
  });

  it("marks the whole line, whatever decoration draws it", () => {
    const state = withEffect([1]);
    const range = state.field(selectionLinesField).iter(0).value;
    expect(range?.spec.class).toBe("cm-selected-line");
  });

  it("ignores line numbers the document does not have", () => {
    expect(highlighted(withEffect([99]))).toEqual([]);
    expect(highlighted(withEffect([-1]))).toEqual([]);
  });

  it("tolerates unsorted and duplicated input", () => {
    expect(highlighted(withEffect([2, 0, 2]))).toEqual([0, 2]);
  });

  it("clears when told there is nothing to highlight", () => {
    expect(highlighted(withEffect([])).length).toBe(0);
    // And re-pointing an already-highlighted state at nothing works too.
    const state = withEffect([1]);
    expect(highlighted(state.update({ effects: setSelectionLines.of([]) }).state)).toEqual([]);
  });

  it("carries its lines through a document change", () => {
    const state = withEffect([1]);
    // A line typed above the highlighted one moves it down with the text.
    const changed = state.update({ changes: { from: 0, insert: "%% note\n" } }).state;
    expect(highlighted(changed)).toEqual([2]);
  });
});

describe("applySelectionLines", () => {
  it("drives a live editor view", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView({ parent: host, doc, extensions: [selectionLinesField] });
    try {
      applySelectionLines(view, [1], true);
      expect(highlighted(view.state)).toEqual([1]);
      // The row is really drawn, not just held in state. CodeMirror repaints
      // on its own frame, so the class lands a tick after the dispatch.
      await vi.waitFor(() =>
        expect(view.dom.querySelectorAll(".cm-selected-line").length).toBeGreaterThan(0),
      );
    } finally {
      view.destroy();
      host.remove();
    }
  });

  it("scrolls nothing and throws nothing on an empty request", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const view = new EditorView({ parent: host, doc, extensions: [selectionLinesField] });
    try {
      applySelectionLines(view, [], true);
      expect(highlighted(view.state)).toEqual([]);
    } finally {
      view.destroy();
      host.remove();
    }
  });
});
