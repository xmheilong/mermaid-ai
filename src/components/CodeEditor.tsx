import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Annotation, Compartment, EditorState, Prec, StateEffect } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { indentUnit, syntaxHighlighting } from "@codemirror/language";
import { indentWithTab } from "@codemirror/commands";
import { mermaid } from "codemirror-lang-mermaid";
import { oneDark } from "@codemirror/theme-one-dark";
import { useThemeStore } from "../theme";
import { commitPreview, useGraphStore } from "../store";
import { lightHighlight } from "./editorHighlight";
import { mermaidFallback } from "./mermaidStream";
import { formatDocument, registerEditorView } from "./editorCommands";
import type { AnyNode, FlowEdge } from "../model/types";
import { selectionLinesField, searchMarksField, setSearchMarks } from "./codeHighlightField";
import { applyMetaFold, metaFold } from "./metaFold";
import { findMatches, useCodeSearch } from "./codeSearch";
import { elementsAtLine } from "../model/codeLines";
import { usePrefs } from "../prefs";
import { t } from "../i18n";
import { hostOwnsFile } from "../host";
import { useFileStore } from "../files";
import { toast, toastError } from "../toast";

/** Dialects codemirror-lang-mermaid actually highlights. */
const LIB_KINDS = new Set(["flowchart", "sequence"]);

/**
 * Marks the edits this component makes to catch up with the store, so they
 * are not reported back as if the user had typed them.
 *
 * Without it the two ends chase each other: dragging a node rewrites the
 * positions comment, the effect below pushes that text into the editor, the
 * editor calls `onChange`, and the store treats it as typing — which records
 * an undo entry and saves the same text as an edit from the editor.
 */
const fromStore = Annotation.define<boolean>();

/**
 * Type size lives in a compartment so changing it reconfigures the running
 * editor. Rebuilding the view instead would throw away the undo history and
 * the cursor every time somebody pressed Ctrl+=.
 */
const fontSize = new Compartment();

function fontTheme(px: number) {
  return EditorView.theme({
    "&": { fontSize: `${px}px` },
    // The gutter reads as chrome rather than as code, so it stays a step
    // behind — but it has to grow with the text, or the line numbers stop
    // lining up with the lines they number.
    ".cm-gutters": { fontSize: `${Math.max(px - 1.5, 8)}px` },
  });
}

/**
 * Ctrl+S / Ctrl+Shift+S inside the editor.
 *
 * The app's global key handler skips editable elements, so the editor has to
 * own these two while it has focus. In a host webview the file belongs to the
 * host: returning false lets the chord bubble to VS Code, whose save is the
 * real one.
 */
function saveFromEditor(asNew: boolean): boolean {
  if (hostOwnsFile()) return false;
  void useGraphStore.getState().checkCode();
  void (asNew ? useFileStore.getState().saveAs() : useFileStore.getState().save())
    .then(() => toast("toast.saved"))
    .catch((err: unknown) => toastError("toast.saveFailed", err));
  return true;
}

/** Ctrl+= / Ctrl+- / Ctrl+0, as every editor binds them. */
const zoomKeymap = [
  ...["Mod-=", "Mod-+", "Mod-Shift-="].map((key) => ({
    // Three spellings of the same press: which one the browser reports
    // depends on the keyboard layout — on an Italian one `+` is a shifted
    // key and `=` is not where a US layout puts it.
    key,
    run: () => {
      usePrefs.getState().nudgeEditorFontSize(1);
      return true;
    },
  })),
  {
    key: "Mod--",
    run: () => {
      usePrefs.getState().nudgeEditorFontSize(-1);
      return true;
    },
  },
  {
    key: "Mod-0",
    run: () => {
      usePrefs.getState().resetEditorFontSize();
      return true;
    },
  },
  {
    // Check the source without leaving the keyboard. `Mod-Enter` is
    // CodeMirror's insert-blank-line, so the check takes the Shift chord.
    key: "Mod-Shift-Enter",
    run: () => {
      void useGraphStore.getState().checkCode();
      return true;
    },
  },
  { key: "Shift-Alt-f", run: formatDocument },
];

/**
 * Make the canvas answer the caret: select what the line under it writes.
 *
 * The line is read from the editor's own document so the answer agrees with
 * the text on screen, even between checks.
 */
function selectLineUnderCaret(state: EditorState): string {
  const line = state.doc.lineAt(state.selection.main.head).number - 1;
  const { nodes, edges } = useGraphStore.getState();
  const elements = elementsAtLine(state.doc.toString(), line, nodes, edges);
  useGraphStore.getState().selectFromCode(elements.nodes, elements.edges);
  return selectionKeyOfSome(elements.nodes, elements.edges);
}

/**
 * What a selection holds, as one comparable string.
 *
 * Two ways of selecting meet here: the caret (which names the elements of one
 * statement) and the canvas (a click, a paste, a new node). The subscription
 * below refreshes the first kind after a re-parse, and must leave the second
 * alone — a paste selects the picture it just added, and the caret sitting on
 * some other line would otherwise clear it.
 */
function selectionKey(state: { nodes: AnyNode[]; edges: FlowEdge[] }): string {
  return selectionKeyOfSome(
    state.nodes.filter((n) => n.selected).map((n) => n.id),
    state.edges.filter((e) => e.selected).map((e) => e.id),
  );
}

function selectionKeyOfSome(nodeIds: string[], edgeIds: string[]): string {
  const sorted = (ids: string[]) => [...ids].sort().join("\u0000");
  return `n:${sorted(nodeIds)}|e:${sorted(edgeIds)}`;
}

/**
 * The parsed elements, ignoring selection and position. A change here means
 * the document now speaks of different things — a new node was typed, one
 * was renamed, the whole file was swapped — which is when a caret that had
 * nothing to select may have something.
 */
function elementIds(state: {
  nodes: Array<{ id: string }>;
  edges: Array<{ id: string }>;
}): string {
  return `${state.nodes.map((n) => n.id).join("\u0000")}|${state.edges
    .map((e) => e.id)
    .join("\u0000")}`;
}

/** CodeMirror-based mermaid editor with syntax highlighting. */
export function CodeEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (code: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  // Keep the latest callback without tearing down the editor. Assigned after
  // commit rather than during render — the updateListener below only fires
  // from user input, which is always post-commit.
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const resolved = useThemeStore((s) => s.resolved);
  const kind = useGraphStore((s) => s.kind);
  const useLib = LIB_KINDS.has(kind);
  const editorFontSize = usePrefs((s) => s.editorFontSize);
  const searchQuery = useCodeSearch((s) => s.query);
  const searchWholeWord = useCodeSearch((s) => s.wholeWord);
  const searchCurrent = useCodeSearch((s) => s.current);
  const lastSearchScroll = useRef("");

  useEffect(() => {
    if (!hostRef.current) return;
    // The selection the caret last made, so the refresh below can tell its own
    // from one the canvas made. Nothing selected counts as the caret's too: a
    // document swap arrives with an empty selection and the caret has to be
    // able to claim it.
    let caretSelection = selectionKey(useGraphStore.getState());
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          // Mermaid's own examples indent two spaces, and a Tab in the editor
          // should produce exactly that rather than moving focus away.
          indentUnit.of("  "),
          metaFold(),
          // The rows the canvas selection lights up, held and mapped by the
          // field so they follow the text the user edits underneath.
          selectionLinesField,
          // Hits of the code dock's search box, drawn the same way.
          searchMarksField,
          useLib ? mermaid() : mermaidFallback,
          ...(resolved === "dark" ? [oneDark] : [syntaxHighlighting(lightHighlight)]),
          EditorView.lineWrapping,
          // The editor is a `role="textbox"`; without a name a screen reader
          // announces it as an unlabelled edit field. Explicitly focusable so
          // the scrollable `.cm-scroller` around it always has key access.
          EditorView.contentAttributes.of({
            "aria-label": t("panel.mermaidSource"),
            tabindex: "0",
          }),
          // `Prec.highest` so our background actually wins over oneDark's.
          // It set #282c34, against which oneDark's own coral token measured
          // 4.38:1 — under the 4.5:1 floor. On the app background the same
          // token reaches 5.76:1, so overriding one colour fixes every
          // token at once rather than patching the palette.
          Prec.highest([
            EditorView.theme({
              "&": { height: "100%", backgroundColor: "transparent" },
              ".cm-scroller": {
                fontFamily: '"Cascadia Code", Consolas, monospace',
                lineHeight: "1.55",
              },
              "&.cm-focused": { outline: "none" },
            }),
            // Same precedence as the theme above and declared after it, so the
            // chosen size wins over the default one either would otherwise set.
            fontSize.of(fontTheme(usePrefs.getState().editorFontSize)),
            keymap.of([
              {
                // The dock has its own find box, so Ctrl+F goes there instead
                // of opening CodeMirror's built-in panel.
                key: "Mod-f",
                run: () => {
                  useCodeSearch.getState().requestFocus();
                  return true;
                },
              },
              { key: "Mod-s", run: () => saveFromEditor(false) },
              { key: "Mod-Shift-s", run: () => saveFromEditor(true) },
              indentWithTab,
              ...zoomKeymap,
            ]),
          ]),
          // Ctrl+wheel, the other half of the convention. Only with the
          // modifier: a bare wheel over code scrolls it.
          EditorView.domEventHandlers({
            wheel(event) {
              if (!event.ctrlKey && !event.metaKey) return false;
              event.preventDefault();
              usePrefs.getState().nudgeEditorFontSize(event.deltaY < 0 ? 1 : -1);
              return true;
            },
          }),
          EditorView.updateListener.of((update) => {
            const echoed = update.transactions.some((tr) => tr.annotation(fromStore));
            if (update.docChanged && !echoed) {
              onChangeRef.current(update.state.doc.toString());
            }
            // Leaving the editor ends the "still typing" period: a pending or
            // soft preview becomes a committed diagnostic. Focus changes are
            // reported by CodeMirror itself, so this works where a blur event
            // on the content element may not be delivered.
            if (update.focusChanged && !update.view.hasFocus) commitPreview();
            // The canvas follows the caret the way the caret follows the
            // canvas — but text pushed in from the store is not a caret move:
            // a drag that rewrites positions must not re-point the selection
            // at whatever line the caret happens to sit on.
            if (update.selectionSet && !echoed)
              caretSelection = selectLineUnderCaret(update.state);
          }),
        ],
      }),
    });
    viewRef.current = view;
    registerEditorView(view);
    applyMetaFold(view);
    // A parse lands after the fact — a check, an undo, or a write from the
    // host. The caret has not moved, but the answer for its line may have.
    let lastIds = elementIds(useGraphStore.getState());
    const unsubscribe = useGraphStore.subscribe((state, previous) => {
      if (state.nodes === previous.nodes && state.edges === previous.edges) return;
      const ids = elementIds(state);
      if (ids === lastIds) return;
      lastIds = ids;
      const current = viewRef.current;
      if (!current || current.state.doc.toString() !== state.code) return;
      const selected = selectionKey(state);
      if (selected !== caretSelection && selected !== selectionKeyOfSome([], [])) return;
      caretSelection = selectLineUnderCaret(current.state);
    });
    return () => {
      unsubscribe();
      view.destroy();
      viewRef.current = null;
      registerEditorView(null);
    };
    // Recreated when the theme or language flips; `value` is synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, useLib]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: fontSize.reconfigure(fontTheme(editorFontSize)),
    });
  }, [editorFontSize]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: fromStore.of(true),
      });
      // Replacing the document drops its folds, and the edit that brought us
      // here was very often a drag rewriting `graph:positions` — so the
      // metadata section would unfold itself every time a node moved.
      applyMetaFold(view);
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const matches = findMatches(view.state.doc.toString(), searchQuery, searchWholeWord);
    const active = matches.length
      ? Math.max(0, Math.min(searchCurrent, matches.length - 1))
      : -1;
    const effects: Array<StateEffect<unknown>> = [
      setSearchMarks.of({ matches, current: active }),
    ];
    const key = `${searchQuery}\u0000${searchWholeWord ? "w" : ""}\u0000${active}`;
    if (active >= 0 && key !== lastSearchScroll.current) {
      effects.push(EditorView.scrollIntoView(matches[active].from, { y: "center" }));
    }
    lastSearchScroll.current = key;
    view.dispatch({ effects });
    // The view is rebuilt when the theme or language flips; the marks have to
    // find the new one, which is why those two are listed too.
  }, [value, searchQuery, searchWholeWord, searchCurrent, resolved, useLib]);

  return <div ref={hostRef} className="code-editor-cm" />;
}
