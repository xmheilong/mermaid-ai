import type { Command, EditorView } from "@codemirror/view";
import { formatMermaid } from "../format";
import { useGraphStore } from "../store";
import { applySelectionLines } from "./codeHighlightField";
import { applyMetaFold } from "./metaFold";
import { findMatches, useCodeSearch } from "./codeSearch";

/**
 * Commands that act on the Mermaid editor from outside it.
 *
 * Their own module rather than exports from `CodeEditor`: the Format button
 * and the command palette both need them, and a file that exports a
 * component plus loose functions loses hot reload.
 *
 * There is only ever one editor, so the view is registered here on mount
 * instead of being threaded through the panel as a ref.
 */
let activeView: EditorView | null = null;

/**
 * The lines the canvas selection last asked the code to light up.
 *
 * The editor unmounts whenever another tab wins the code panel, and a
 * selection made while it is away must still be honoured when the code tab
 * comes back — so the request outlives the view that first received it.
 */
let lastReveal: readonly number[] = [];

export function registerEditorView(view: EditorView | null) {
  activeView = view;
  // A remount replays the standing request, without scrolling: the code tab
  // coming back is not a canvas click, and the page should not jump under it.
  if (view && lastReveal.length > 0) applySelectionLines(view, lastReveal, false);
}

/**
 * Light up the lines the canvas has selected — nodes and connections alike —
 * scrolling the first of them into view only when the request is a fresh
 * selection rather than a rewrite of the text underneath one.
 *
 * `lines` are 0-based, already computed against the current document; empty
 * means the selection went away and any highlight goes with it. With no view
 * mounted there is nothing to light, and the request is held for the next
 * mount instead of being dropped.
 */
export function revealLines(lines: readonly number[], scroll: boolean): void {
  lastReveal = lines;
  if (activeView) applySelectionLines(activeView, lines, scroll);
}

/**
 * Reindent the document in place.
 *
 * A whole-document change rather than a fresh state, so it lands as one undo
 * entry, and the cursor is carried through it — formatting while typing must
 * not send you back to line 1.
 */
export const formatDocument: Command = (view) => {
  const current = view.state.doc.toString();
  const formatted = formatMermaid(current);
  if (formatted === current) return false;
  const head = view.state.selection.main.head;
  view.dispatch({
    changes: { from: 0, to: current.length, insert: formatted },
    selection: { anchor: Math.min(head, formatted.length) },
    scrollIntoView: true,
  });
  // The rewrite took the folds with it.
  applyMetaFold(view);
  return true;
};

/**
 * Format whatever the user is looking at.
 *
 * Through the editor when it is mounted, so the cursor survives; through the
 * store when it is not — the chat tab unmounts it, and a command should not
 * depend on which tab happens to be open.
 */
export function formatActiveEditor(): boolean {
  if (activeView) return formatDocument(activeView);
  const store = useGraphStore.getState();
  const formatted = formatMermaid(store.code);
  if (formatted === store.code) return false;
  store.setCodeFromEditor(formatted);
  return true;
}

/**
 * Replace the current search hit with the replacement text.
 *
 * The edit goes through the editor when it is mounted so it lands as one undo
 * entry and the caret follows the replacement; otherwise it falls back to the
 * store the same way formatting does.
 */
export function replaceCurrentMatch(): boolean {
  const { query, replacement, wholeWord, current } = useCodeSearch.getState();
  if (!query) return false;
  const view = activeView;
  const code = view ? view.state.doc.toString() : useGraphStore.getState().code;
  const matches = findMatches(code, query, wholeWord);
  if (matches.length === 0) return false;
  const index = Math.max(0, Math.min(current, matches.length - 1));
  const match = matches[index];
  if (view) {
    view.dispatch({
      changes: { from: match.from, to: match.to, insert: replacement },
      selection: { anchor: match.from + replacement.length },
      userEvent: "input.replace",
      scrollIntoView: true,
    });
  } else {
    const next = code.slice(0, match.from) + replacement + code.slice(match.to);
    useGraphStore.getState().setCodeFromEditor(next);
  }
  const remaining = findMatches(
    view ? view.state.doc.toString() : useGraphStore.getState().code,
    query,
    wholeWord,
  );
  useCodeSearch
    .getState()
    .setCurrent(remaining.length ? Math.min(index, remaining.length - 1) : 0);
  return true;
}

/** Replace every current search hit in one undoable edit. */
export function replaceAllMatches(): boolean {
  const { query, replacement, wholeWord } = useCodeSearch.getState();
  if (!query) return false;
  const view = activeView;
  const code = view ? view.state.doc.toString() : useGraphStore.getState().code;
  const matches = findMatches(code, query, wholeWord);
  if (matches.length === 0) return false;
  if (view) {
    view.dispatch({
      changes: matches.map((match) => ({
        from: match.from,
        to: match.to,
        insert: replacement,
      })),
      userEvent: "input.replace",
    });
  } else {
    let next = "";
    let at = 0;
    for (const match of matches) {
      next += code.slice(at, match.from) + replacement;
      at = match.to;
    }
    next += code.slice(at);
    useGraphStore.getState().setCodeFromEditor(next);
  }
  useCodeSearch.getState().setCurrent(0);
  return true;
}
