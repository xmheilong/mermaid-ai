import { Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";

/**
 * The rows of the source that belong to what the canvas has selected.
 *
 * Clicking a node or a connection lights up its lines in the Mermaid editor,
 * so the two views answer the same question the outline already does: where
 * is this thing written? The lines arrive from `codeLinesForSelection`
 * (0-based, recomputed from the current text on every change — nothing here
 * may outlive the document it pointed into) and are held as whole-line
 * decorations. CodeMirror's own `map` carries them through the edits the
 * user makes underneath, so a highlight does not jump when someone types
 * above it; re-pointing the field at a fresh set, or at nothing, is one
 * effect away.
 */

export const setSelectionLines = StateEffect.define<readonly number[]>();

const lineMark = Decoration.line({ class: "cm-selected-line" });

function decorationsFor(
  lines: readonly number[],
  doc: EditorView["state"]["doc"],
): DecorationSet {
  const built: Array<Range<Decoration>> = [];
  for (const line of new Set(lines)) {
    if (!Number.isInteger(line) || line < 0 || line >= doc.lines) continue;
    const row = doc.line(line + 1);
    built.push(lineMark.range(row.from));
  }
  // `true`: the ranges must be position-ordered, and the caller's order is
  // the selection's, not the document's.
  return built.length > 0 ? Decoration.set(built, true) : Decoration.none;
}

export const selectionLinesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSelectionLines)) {
        return decorationsFor(effect.value, tr.state.doc);
      }
    }
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  // Held in the field for mapping through edits, but drawn only because the
  // decorations facet reads it — without this the highlight exists in state
  // and never reaches the screen.
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Point the editor's highlight at these lines, scrolling the first one into
 * view only when asked to — a canvas click wants to show you where the thing
 * lives, but an edit that merely rewrote the text under an existing
 * highlight must not drag the page away from the cursor.
 */
export function applySelectionLines(
  view: EditorView,
  lines: readonly number[],
  scroll: boolean,
): void {
  const effects: Array<StateEffect<unknown>> = [setSelectionLines.of(lines)];
  // The caret's own line is on screen by definition, so a request that
  // includes it — a fresh selection made *from* the editor — must not drag
  // the page away from the person typing there.
  const caret = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  if (scroll && !lines.includes(caret)) {
    for (const line of lines) {
      if (Number.isInteger(line) && line >= 0 && line < view.state.doc.lines) {
        effects.push(EditorView.scrollIntoView(view.state.doc.line(line + 1).from));
        break;
      }
    }
  }
  view.dispatch({ effects });
}
