import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { registerEditorView, revealLines } from "./editorCommands";
import { selectionLinesField } from "./codeHighlightField";

// jsdom's Range cannot report geometry, and CodeMirror measures with it —
// see `codeHighlightField.test.ts`, which sets the same answer up.
beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
  }
});

const doc = "flowchart TD\n    A --> B\n    B --> C\n";

function mountView(): { view: EditorView; host: HTMLDivElement } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const view = new EditorView({ parent: host, doc, extensions: [selectionLinesField] });
  return { view, host };
}

/** The highlighted lines of a view, 0-based. */
function highlighted(view: EditorView): number[] {
  const out: number[] = [];
  view.state.field(selectionLinesField).between(0, view.state.doc.length, (from) => {
    out.push(view.state.doc.lineAt(from).number - 1);
  });
  return out;
}

afterEach(() => registerEditorView(null));

/**
 * `revealLines` is the one door the rest of the application knocks on: the
 * code panel translates the canvas selection into lines and hands them over.
 * The view is mounted elsewhere (and may not be mounted at all — the panel
 * unmounts its editor when another tab is showing), so the command has to
 * work regardless of what is on screen.
 */
describe("revealLines", () => {
  it("highlights the lines of the mounted view", () => {
    const { view, host } = mountView();
    registerEditorView(view);
    try {
      revealLines([1], true);
      expect(highlighted(view)).toEqual([1]);
    } finally {
      view.destroy();
      host.remove();
    }
  });

  it("clears the highlight when told there is nothing selected", () => {
    const { view, host } = mountView();
    registerEditorView(view);
    try {
      revealLines([1], true);
      revealLines([], false);
      expect(highlighted(view)).toEqual([]);
    } finally {
      view.destroy();
      host.remove();
    }
  });

  it("answers nothing without a view, quietly", () => {
    registerEditorView(null);
    expect(() => revealLines([1], true)).not.toThrow();
  });

  it("re-applies its last request to a freshly mounted view", () => {
    // The editor unmounts when another tab wins the panel and remounts when
    // the code tab comes back; the highlight must be waiting for it.
    const first = mountView();
    registerEditorView(first.view);
    revealLines([2], false);
    first.view.destroy();
    first.host.remove();

    const second = mountView();
    registerEditorView(second.view);
    try {
      expect(highlighted(second.view)).toEqual([2]);
    } finally {
      second.view.destroy();
      second.host.remove();
    }
  });
});
