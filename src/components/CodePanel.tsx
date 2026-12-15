import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useGraphStore } from "../store";
import { CodeEditor } from "./CodeEditor";
import { PromptPanel } from "./PromptPanel";
import { formatActiveEditor, revealLines } from "./editorCommands";
import { codeLinesForSelection } from "../model/codeLines";
import { MermaidPreview } from "./MermaidPreview";
// The chat, with its engines, services, vaults and their forms, is loaded when
// its tab is first opened: most sessions never open it, and the editor's
// first load should not wait for it.
const AiPanel = lazy(() => import("./AiPanel").then((m) => ({ default: m.AiPanel })));
import { Modal } from "./Modal";
import { MAX_EDITOR_FONT_SIZE, MIN_EDITOR_FONT_SIZE, usePrefs } from "../prefs";
import { useLayoutStore } from "../layoutStore";
import { useT } from "../i18n";

/**
 * The editor's own strip: what an IDE puts under the tab bar.
 *
 * Formatting and type size are both here rather than in the application
 * toolbar because they act on the code and on nothing else — and because
 * the keyboard bindings for them (Shift+Alt+F, Ctrl+=) only fire while the
 * editor has focus, so this is where you look for them.
 */
function EditorBar({ onExpand }: { onExpand: () => void }) {
  const fontSize = usePrefs((s) => s.editorFontSize);
  const nudge = usePrefs((s) => s.nudgeEditorFontSize);
  const reset = usePrefs((s) => s.resetEditorFontSize);
  const t = useT();

  return (
    <div className="editor-bar">
      <div className="editor-bar-left">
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
      </div>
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
  );
}

export function CodePanel() {
  const code = useGraphStore((s) => s.code);
  const parseError = useGraphStore((s) => s.parseError);
  const warning = useGraphStore((s) => s.warning);
  const aiOpen = useGraphStore((s) => s.aiOpen);
  const setCodeFromEditor = useGraphStore((s) => s.setCodeFromEditor);
  // Shared with the inspector below, which shows the diagram's own
  // properties only under the Mermaid tab — the other tabs have their own
  // subject and no use for it.
  const tab = useLayoutStore((s) => s.sourceTab);
  const setTab = useLayoutStore((s) => s.setSourceTab);
  const [expanded, setExpanded] = useState(false);
  const t = useT();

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

  // The toolbar opens the panel with "Generate with AI": whatever clause was
  // on screen, the AI tab is the point of the gesture. Adjusted during render
  // (the docs' pattern for "hold this state, but jump at a prop change") so
  // the old tab never glides in for a frame first.
  const [seenAiOpen, setSeenAiOpen] = useState(aiOpen);
  if (aiOpen !== seenAiOpen) {
    setSeenAiOpen(aiOpen);
    if (aiOpen) setTab("generate");
  }

  return (
    <section className="code-panel" aria-label={t("panel.mermaidSource")}>
      <div className="tabs" role="tablist" aria-label={t("panel.sourceView")}>
        <button
          className={tab === "code" ? "tab active" : "tab"}
          role="tab"
          id="tab-code"
          aria-selected={tab === "code"}
          aria-controls="panel-code"
          onClick={() => setTab("code")}
        >
          {t("panel.tabCode")}
        </button>
        <button
          className={tab === "generate" ? "tab active" : "tab"}
          role="tab"
          id="tab-generate"
          aria-selected={tab === "generate"}
          aria-controls="panel-generate"
          onClick={() => setTab("generate")}
        >
          {t("ai.tab")}
        </button>
        <button
          className={tab === "prompt" ? "tab active" : "tab"}
          role="tab"
          id="tab-prompt"
          aria-selected={tab === "prompt"}
          aria-controls="panel-prompt"
          onClick={() => setTab("prompt")}
        >
          {t("prompt.tab")}
        </button>
      </div>
      {tab === "code" ? (
        <div id="panel-code" role="tabpanel" aria-labelledby="tab-code" className="tabpanel">
          <EditorBar onExpand={() => setExpanded(true)} />
          <CodeEditor value={code} onChange={setCodeFromEditor} />
          {/* Not a live region: these are only rendered on the code tab, so
              announcing from here would go silent whenever the user is on
              the chat tab or working on the canvas. `StatusAnnouncer` in
              App.tsx is always mounted and owns the announcement. */}
          {parseError && <div className="parse-error">{parseError}</div>}
          {!parseError && warning && <div className="parse-warning">{warning}</div>}
        </div>
      ) : tab === "prompt" ? (
        <div
          id="panel-prompt"
          role="tabpanel"
          aria-labelledby="tab-prompt"
          className="tabpanel"
        >
          <PromptPanel />
        </div>
      ) : (
        <div
          id="panel-generate"
          role="tabpanel"
          aria-labelledby="tab-generate"
          className="tabpanel"
        >
          <Suspense fallback={<p className="palette-hint">{t("ai.loading")}</p>}>
            <AiPanel />
          </Suspense>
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
