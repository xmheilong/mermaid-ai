import { useEffect, useMemo, useRef, useState } from "react";
import { useGraphStore } from "../store";
import { CodeEditor } from "./CodeEditor";
import {
  formatActiveEditor,
  replaceAllMatches,
  replaceCurrentMatch,
  revealLines,
} from "./editorCommands";
import { codeLinesForSelection } from "../model/codeLines";
import { findMatches, useCodeSearch } from "./codeSearch";
import { MermaidPreview } from "./MermaidPreview";
import { Modal } from "./Modal";
import { MAX_EDITOR_FONT_SIZE, MIN_EDITOR_FONT_SIZE, usePrefs } from "../prefs";
import { clampCodeHeight, MIN_CODE_HEIGHT, useLayoutStore } from "../layoutStore";
import { Inspector } from "./Inspector";
import { useT } from "../i18n";

/**
 * The editor's own strip: what an IDE puts under the tab bar.
 *
 * Formatting and type size are both here rather than in the application
 * toolbar because they act on the code and on nothing else — and because
 * the keyboard bindings for them (Shift+Alt+F, Ctrl+=) only fire while the
 * editor has focus, so this is where you look for them.
 */
/**
 * Find and replace over the Mermaid source.
 *
 * It lives in the editor's own strip so the hits it highlights are the lines
 * right below it. The query and replacement are held in `useCodeSearch`
 * because the AI panel's context menu can fill the box from outside the dock.
 */
function CodeSearchBox() {
  const query = useCodeSearch((s) => s.query);
  const replacement = useCodeSearch((s) => s.replacement);
  const replaceOpen = useCodeSearch((s) => s.replaceOpen);
  const wholeWord = useCodeSearch((s) => s.wholeWord);
  const current = useCodeSearch((s) => s.current);
  const focusSeq = useCodeSearch((s) => s.focusSeq);
  const code = useGraphStore((s) => s.code);
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => findMatches(code, query, wholeWord), [code, query, wholeWord]);
  const activeIndex = matches.length ? Math.max(0, Math.min(current, matches.length - 1)) : -1;

  useEffect(() => {
    if (focusSeq === 0) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusSeq]);

  const step = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    useCodeSearch
      .getState()
      .setCurrent((activeIndex + direction + matches.length) % matches.length);
  };

  return (
    <div className="editor-search" role="search">
      <input
        ref={inputRef}
        className="editor-search-input"
        type="text"
        value={query}
        spellCheck={false}
        placeholder={t("editor.searchPlaceholder")}
        aria-label={t("editor.searchPlaceholder")}
        onChange={(e) => useCodeSearch.getState().setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            useCodeSearch.getState().clear();
            e.currentTarget.blur();
          }
        }}
      />
      {query && (
        <span className="editor-search-count" role="status" aria-live="polite">
          {matches.length ? `${activeIndex + 1}/${matches.length}` : "0/0"}
        </span>
      )}
      <button
        type="button"
        className="editor-action editor-search-next"
        title={t("editor.searchPrev")}
        aria-label={t("editor.searchPrev")}
        disabled={matches.length === 0}
        onClick={() => step(-1)}
      >
        <span aria-hidden="true">↑</span>
      </button>
      <button
        type="button"
        className="editor-action editor-search-next"
        title={t("editor.searchNext")}
        aria-label={t("editor.searchNext")}
        disabled={matches.length === 0}
        onClick={() => step(1)}
      >
        <span aria-hidden="true">↓</span>
      </button>
      <button
        type="button"
        className={`editor-action editor-search-toggle${wholeWord ? " active" : ""}`}
        title={t("editor.wholeWord")}
        aria-label={t("editor.wholeWord")}
        aria-pressed={wholeWord}
        onClick={() => useCodeSearch.getState().setWholeWord(!wholeWord)}
      >
        <span aria-hidden="true">ab</span>
      </button>
      <button
        type="button"
        className={`editor-action editor-search-toggle${replaceOpen ? " active" : ""}`}
        title={t("editor.replaceToggle")}
        aria-label={t("editor.replaceToggle")}
        aria-expanded={replaceOpen}
        aria-pressed={replaceOpen}
        onClick={() => useCodeSearch.getState().setReplaceOpen(!replaceOpen)}
      >
        <span aria-hidden="true">⇄</span>
      </button>
      {replaceOpen && (
        <div className="editor-replace-row">
          <input
            className="editor-search-input editor-replace-input"
            type="text"
            value={replacement}
            spellCheck={false}
            placeholder={t("editor.replacePlaceholder")}
            aria-label={t("editor.replacePlaceholder")}
            onChange={(e) => useCodeSearch.getState().setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceCurrentMatch();
              } else if (e.key === "Escape") {
                e.preventDefault();
                useCodeSearch.getState().setReplaceOpen(false);
              }
            }}
          />
          <button
            type="button"
            className="editor-action"
            title={t("editor.replace")}
            disabled={matches.length === 0}
            onClick={() => replaceCurrentMatch()}
          >
            {t("editor.replace")}
          </button>
          <button
            type="button"
            className="editor-action"
            title={t("editor.replaceAll")}
            disabled={matches.length === 0}
            onClick={() => replaceAllMatches()}
          >
            {t("editor.replaceAll")}
          </button>
        </div>
      )}
      {query && (
        <button
          type="button"
          className="editor-action editor-search-clear"
          title={t("editor.searchClear")}
          aria-label={t("editor.searchClear")}
          onClick={() => {
            useCodeSearch.getState().clear();
            inputRef.current?.focus();
          }}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}

function EditorBar({
  open,
  onToggle,
  onExpand,
}: {
  open: boolean;
  onToggle: () => void;
  onExpand: () => void;
}) {
  const fontSize = usePrefs((s) => s.editorFontSize);
  const nudge = usePrefs((s) => s.nudgeEditorFontSize);
  const reset = usePrefs((s) => s.resetEditorFontSize);
  const checkCode = useGraphStore((s) => s.checkCode);
  const previewError = useGraphStore((s) => s.previewError);
  const previewing = useGraphStore((s) => s.previewing);
  const t = useT();
  const toggleLabel = open ? t("panel.collapseCode") : t("panel.expandCode");

  return (
    <div className="editor-bar">
      <div className="editor-bar-left">
        <button
          type="button"
          className="editor-action code-toggle"
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-expanded={open}
          onClick={onToggle}
        >
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        <span className="code-title">{t("panel.codeTitle")}</span>
        {previewError ? (
          <span className="editor-status editor-status-soft" role="status" title={previewError}>
            {t("editor.previewIncomplete")}
          </span>
        ) : previewing ? (
          <span className="editor-status" role="status">
            {t("editor.parsing")}
          </span>
        ) : null}
        {open && (
          <>
            <button
              type="button"
              className="editor-action editor-check"
              title={t("editor.checkHint")}
              // Keep focus in the editor: the blur handler would otherwise
              // commit the current preview and this click would check again.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void checkCode()}
            >
              {t("editor.check")}
            </button>
            <button
              type="button"
              className="editor-action"
              title={t("editor.formatHint")}
              onClick={() => formatActiveEditor()}
            >
              {t("editor.format")}
            </button>
            {/* The Preview tab used to be the way to Mermaid's own rendering of a
                wide diagram. The tab is gone; this opens the same rendering over
                the column instead of spending a tab on it. */}
            <button
              type="button"
              className="editor-action editor-expand"
              title={t("panel.expandHint")}
              aria-label={t("panel.expand")}
              onClick={onExpand}
            >
              <span aria-hidden="true">⤢</span>
            </button>
          </>
        )}
      </div>
      {open && (
        <div className="editor-bar-right">
          <CodeSearchBox />
          <div className="editor-zoom" role="group" aria-label={t("editor.fontSize")}>
            <button
              type="button"
              className="editor-action"
              title={t("editor.fontSmaller")}
              aria-label={t("editor.fontSmaller")}
              disabled={fontSize <= MIN_EDITOR_FONT_SIZE}
              onClick={() => nudge(-1)}
            >
              <span aria-hidden="true">A−</span>
            </button>
            {/* Clicking the number puts it back, the way a zoom readout does. */}
            <button
              type="button"
              className="editor-action editor-zoom-value"
              title={t("editor.fontReset")}
              aria-label={t("editor.fontReset")}
              onClick={() => reset()}
            >
              {fontSize}px
            </button>
            <button
              type="button"
              className="editor-action"
              title={t("editor.fontLarger")}
              aria-label={t("editor.fontLarger")}
              disabled={fontSize >= MAX_EDITOR_FONT_SIZE}
              onClick={() => nudge(1)}
            >
              <span aria-hidden="true">A+</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CodePanel() {
  const code = useGraphStore((s) => s.code);
  const parseError = useGraphStore((s) => s.parseError);
  const warning = useGraphStore((s) => s.warning);
  const setCodeFromEditor = useGraphStore((s) => s.setCodeFromEditor);
  const open = useLayoutStore((s) => s.codeOpen);
  const height = useLayoutStore((s) => s.codeHeight);
  const toggleCode = useLayoutStore((s) => s.toggleCode);
  const setCodeHeight = useLayoutStore((s) => s.setCodeHeight);
  const resetCodeHeight = useLayoutStore((s) => s.resetCodeHeight);
  const inspectorOpen = useLayoutStore((s) => s.inspectorOpen);
  const setInspectorOpen = useLayoutStore((s) => s.setInspectorOpen);
  const [expanded, setExpanded] = useState(false);
  const t = useT();

  const panelRef = useRef<HTMLElement>(null);
  const dragStart = useRef<{ y: number; height: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [heightNow, setHeightNow] = useState(MIN_CODE_HEIGHT);

  useEffect(() => {
    const el = panelRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeightNow(el.getBoundingClientRect().height));
    observer.observe(el);
    setHeightNow(el.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!dragging) return;
    document.body.classList.add("resizing-code");
    return () => document.body.classList.remove("resizing-code");
  }, [dragging]);

  const measure = () => panelRef.current?.getBoundingClientRect().height ?? heightNow;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragStart.current = { y: e.clientY, height: measure() };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = dragStart.current;
    if (!from) return;
    // Dragging upward grows the dock; the canvas above gives up the room.
    setCodeHeight(from.height + (from.y - e.clientY));
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return;
    dragStart.current = null;
    setDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowUp") setCodeHeight(measure() + step);
    else if (e.key === "ArrowDown") setCodeHeight(measure() - step);
    else if (e.key === "Home" || e.key === "End") resetCodeHeight();
    else return;
    e.preventDefault();
    // Otherwise the canvas's window-level arrow handler would nudge the
    // selected node by a pixel on every resize key.
    e.stopPropagation();
  };

  // The selection, as a signature rather than the arrays themselves: this
  // component re-renders on code edits already, and a drag rewrites `nodes`
  // every frame, so subscribing to the arrays would redraw the panel through
  // the whole gesture. Only a change of *which* elements are selected — or
  // of the code under a standing selection — reaches the effect below.
  const selectionSig = useGraphStore((s) => {
    const nodes = s.nodes.flatMap((n) => (n.selected ? [n.id] : []));
    const edges = s.edges.flatMap((e) => (e.selected ? [e.id] : []));
    return `${nodes.join(",")}|${edges.join(",")}`;
  });

  // The selection lights its lines up in the editor: click a connection and
  // its `A --> B` row glows, click a node and its statement does. A fresh
  // selection scrolls the first line into view; a code edit under a standing
  // selection only re-derives the lines from the new text, so typing never
  // drags the page away from the cursor.
  const lastSelectionSig = useRef<string | null>(null);
  useEffect(() => {
    const fresh = selectionSig !== lastSelectionSig.current;
    lastSelectionSig.current = selectionSig;
    const { nodes, edges } = useGraphStore.getState();
    revealLines(
      codeLinesForSelection(
        code,
        nodes.filter((n) => n.selected),
        edges.filter((e) => e.selected),
      ),
      fresh,
    );
  }, [code, selectionSig]);

  return (
    <section
      ref={panelRef}
      className={`code-panel${open ? "" : " collapsed"}`}
      style={open && height !== null ? { height } : undefined}
      aria-label={t("panel.mermaidSource")}
    >
      {open && (
        // A focusable separator carrying a value is the ARIA window-splitter
        // pattern, and it is what a resize handle is; the rules below only
        // know the decorative kind of separator, which has neither.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          className={`code-resizer${dragging ? " dragging" : ""}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("panel.resizeCode")}
          aria-valuenow={Math.round(heightNow)}
          aria-valuemin={MIN_CODE_HEIGHT}
          aria-valuemax={clampCodeHeight(Number.POSITIVE_INFINITY)}
          title={t("panel.resizeCodeHint")}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => resetCodeHeight()}
          onKeyDown={onKeyDown}
        />
      )}
      <EditorBar open={open} onToggle={toggleCode} onExpand={() => setExpanded(true)} />
      {open && (
        <div className="code-body">
          <div className="code-editor-pane">
            <CodeEditor value={code} onChange={setCodeFromEditor} />
            {/* Not a live region: these are only rendered while the dock is open,
                so announcing from here would go silent whenever it is collapsed.
                `StatusAnnouncer` in App.tsx is always mounted and owns the
                announcement. */}
            {parseError && <div className="parse-error">{parseError}</div>}
            {!parseError && warning && <div className="parse-warning">{warning}</div>}
          </div>
          {inspectorOpen && selectionSig !== "|" ? (
            <Inspector />
          ) : (
            <button
              type="button"
              className={`inspector-restore${inspectorOpen ? " on" : ""}`}
              title={t(inspectorOpen ? "panel.closeInspector" : "panel.openInspector")}
              aria-label={t(inspectorOpen ? "panel.closeInspector" : "panel.openInspector")}
              aria-pressed={inspectorOpen}
              onClick={() => setInspectorOpen(!inspectorOpen)}
            >
              <span aria-hidden="true">{inspectorOpen ? "›" : "‹"}</span>
              <span>{t("panel.inspector")}</span>
            </button>
          )}
        </div>
      )}
      {expanded && (
        <Modal
          title={t("panel.previewTitle")}
          className="preview-modal"
          onClose={() => setExpanded(false)}
        >
          {/* Drawn rather than moved: the canvas is already the picture, and
              this copy is sized to fill the dialog. */}
          <MermaidPreview code={code} className="preview-full" />
          <div className="modal-actions">
            <button onClick={() => setExpanded(false)}>{t("common.close")}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
