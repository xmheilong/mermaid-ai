import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGraphStore } from "../store";
import { aiMode } from "../ai/provider";
import {
  browserEngineAvailable,
  codebuddyEngineAvailable,
  hostSynced,
  opencodeEngineAvailable,
  LOCAL_CONNECTION_ID,
  remoteEngineAvailable,
  useAiEngine,
  type AiEngine,
} from "../ai/engine";
import {
  conversationDocumentKey,
  hostAi,
  type AcpConversation,
  type AcpEngine,
  type AcpSessions,
  type HostInfo,
} from "../ai/hostBridge";
import { useWorkspace } from "../workspace";
import { suggestions } from "../ai/suggest";
import {
  defaultRequestKey,
  MODE_PLACEHOLDER_KEYS,
  PROMPT_MODES,
  useAiPrompt,
  type PromptMode,
} from "../ai/prompt";
import { splitAnswer } from "../ai/answer";
import { createDocFromCode } from "../documents";
import { CanvasPreview } from "./CanvasPreview";
import { useLayoutStore } from "../layoutStore";
import { useCodeSearch } from "./codeSearch";
import { AiRemoteSettings } from "./AiRemoteSettings";
import {
  isLocalUrl,
  presetOf,
  probeServer,
  SERVER_PRESETS,
  type Reachability,
  type ServerPreset,
  type ServerSettings,
} from "../ai/server";
import { remoteAdvice, serverAdvice } from "../ai/serverAdvice";
import type { AiModel, AiTurn } from "../ai/types";
import { useT } from "../i18n";

const COMPOSER_STORAGE_KEY = "graph:ai-composer-height";
/** The input box's own floor: tall enough to show 现有图's full placeholder. */
const MIN_COMPOSER_HEIGHT = 220;
const MAX_COMPOSER_HEIGHT = 420;
/** Some of the panel is kept for the conversation above the input. */
const MIN_THREAD_HEIGHT = 120;

function loadComposerHeight(): number | null {
  try {
    const raw = localStorage.getItem(COMPOSER_STORAGE_KEY);
    if (!raw) return null;
    const height = (JSON.parse(raw) as { height?: unknown }).height;
    return typeof height === "number" && Number.isFinite(height) ? height : null;
  } catch {
    return null;
  }
}

/**
 * The Generate panel, as the conversation two people would have about a
 * diagram: what you asked, what was said, and a composer underneath to ask
 * the next thing.
 *
 * It answers; it does not edit. The canvas is the person's, so an answer that
 * proposes a different shape is shown here as its source and a read-only
 * picture, and the drawing stays exactly as they left it. That is also why no
 * exchange carries a "way back": nothing was put anywhere.
 */
export function AiPanel() {
  const turns = useGraphStore((s) => s.aiTurns);
  const model = useGraphStore((s) => s.aiModel);
  const modelStatus = useGraphStore((s) => s.aiModelStatus);
  const setModel = useGraphStore((s) => s.setAiModel);
  const send = useGraphStore((s) => s.aiGenerate);
  const cancel = useGraphStore((s) => s.aiCancel);
  const clear = useGraphStore((s) => s.aiClear);
  const storedEngine = useAiEngine((s) => s.engine);
  const setEngine = useAiEngine((s) => s.setEngine);
  const server = useAiEngine((s) => s.server);
  const remote = useAiEngine((s) => s.connections.find((c) => c.id === s.connectionId) ?? null);
  // The half-typed request lives in the store, not in component state: the
  // Generate tab is mounted only while shown, so a `useState` here would
  // forget what was typed the moment the Mermaid tab took the panel's place.
  // In the store the draft survives the round trip, and it follows the
  // document the way the thread does.
  const request = useGraphStore((s) => s.aiDraft);
  const setRequest = useGraphStore((s) => s.setAiDraft);
  const t = useT();
  // When Mermaid-AI itself runs inside CodeBuddy, Generate is pinned to
  // CodeBuddy's own agent and the project open in this window: the engine
  // picker is hidden and the host lists only that project's conversations.
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  useEffect(() => {
    let live = true;
    const ai = hostAi();
    if (!ai?.hostInfo) {
      setHostInfo({ insideCodeBuddy: false });
      return;
    }
    void ai.hostInfo().then(
      (info) => live && setHostInfo(info),
      () => live && setHostInfo({ insideCodeBuddy: false }),
    );
    return () => {
      live = false;
    };
  }, []);
  const insideCodeBuddy = hostInfo?.insideCodeBuddy === true;
  const engine: AiEngine = insideCodeBuddy ? "codebuddy" : storedEngine;
  useEffect(() => {
    if (insideCodeBuddy && storedEngine !== "codebuddy") setEngine("codebuddy");
  }, [insideCodeBuddy, storedEngine, setEngine]);
  // Whether this window can borrow an agent over ACP. A property of the
  // window rather than of the diagram, but not a fixed one: the folder can be
  // opened in CodeBuddy while the panel is already up, so the answer is asked
  // again whenever the engine changes — selecting one is exactly when the user
  // wants to know whether it can answer now.
  const onAcp = engine === "codebuddy" || engine === "opencode";
  const acpEngine: AcpEngine = engine === "opencode" ? "opencode" : "codebuddy";
  const [acp, setAcp] = useState<{ available: boolean; detail: string } | null>(null);
  const [selectionMenu, setSelectionMenu] = useState<{
    x: number;
    y: number;
    text: string;
  } | null>(null);
  // The picture opened large inside the panel, beside the canvas it answers.
  // Local component state: it is a look, not a place, and closing it leaves
  // the conversation exactly where it was.
  const [zoomed, setZoomed] = useState<{ code: string; label: string } | null>(null);
  const zoomClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!zoomed) return;
    zoomClose.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setZoomed(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoomed]);
  useEffect(() => {
    setAcp(null);
    const ai = hostAi();
    if (!onAcp || !ai?.acpStatus) return;
    let live = true;
    void ai.acpStatus(acpEngine).then(
      (status) => live && setAcp(status),
      () => live && setAcp({ available: false, detail: "no-window" }),
    );
    return () => {
      live = false;
    };
  }, [onAcp, acpEngine]);

  // Which conversation this document writes into. Listing costs one CLI
  // process per open window, so it happens when the picker is shown and when
  // the person asks for it again — never on every keystroke. The choice is
  // kept per diagram document, so switching canvas tabs reloads the picker
  // instead of carrying the previous diagram's conversation across.
  const workspace = useWorkspace((s) => s);
  const docKey = workspace.activeId ? conversationDocumentKey() : undefined;
  // A zoomed preview belongs to the conversation it was opened from.
  useEffect(() => {
    setZoomed(null);
  }, [docKey]);
  const [sessions, setSessions] = useState<AcpSessions | null>(null);
  const [choice, setChoice] = useState<string>("");
  const [listing, setListing] = useState(false);
  const loadSeq = useRef(0);
  const loadSessions = useCallback(async () => {
    const ai = hostAi();
    if (!onAcp || !ai?.acpSessions) return;
    const seq = ++loadSeq.current;
    setListing(true);
    try {
      const listed = await ai.acpSessions(acpEngine, docKey);
      if (seq !== loadSeq.current) return;
      setSessions(listed);
      setChoice(listed.choice?.sessionId ?? "");
    } catch {
      // The line above the picker already says why nothing can answer.
    } finally {
      if (seq === loadSeq.current) setListing(false);
    }
  }, [onAcp, acpEngine, docKey]);

  const mode = aiMode();
  const promptMode = useAiPrompt((s) => s.mode);
  const setPromptMode = useAiPrompt((s) => s.setMode);
  const working = (turns[turns.length - 1]?.state ?? null) === "working";
  const onServer = engine === "server";
  const onRemote = engine === "remote";
  const onBrowser = engine === "browser";
  const conversations: AcpConversation[] =
    sessions?.projects.flatMap((project) => project.sessions) ?? [];
  const chosen =
    choice === "" ? null : (conversations.find((s) => s.sessionId === choice) ?? null);
  // A conversation someone else is answering cannot take this turn: the CLI
  // would queue behind it or refuse, and either way the wrong thread would
  // look like it was picked.
  const chosenRunning = chosen?.running === true;
  // Another engine or another diagram means another list and another
  // remembered conversation; the old one is not shown while the new one is
  // being read.
  useEffect(() => {
    loadSeq.current++;
    setSessions(null);
    setChoice("");
  }, [engine, docKey]);
  useEffect(() => {
    if (!onAcp || acp?.available !== true) return;
    void loadSessions();
  }, [onAcp, acp?.available, loadSessions]);
  // After a turn the list has changed: a conversation picked as "new" exists
  // now, and the extension has bound this document to it.
  const wasWorking = useRef(false);
  useEffect(() => {
    if (working) {
      wasWorking.current = true;
      return;
    }
    if (!wasWorking.current) return;
    wasWorking.current = false;
    if (onAcp) void loadSessions();
  }, [working, onAcp, loadSessions]);

  const pick = (value: string) => {
    if (!value) return;
    setChoice(value);
    const ai = hostAi();
    if (!ai?.acpChoose) return;
    const project = sessions?.projects.find((p) =>
      p.sessions.some((s) => s.sessionId === value),
    );
    if (project) {
      void ai.acpChoose({ folder: project.folder, sessionId: value }, acpEngine, docKey);
    }
  };
  const acpUnavailable = () =>
    engine === "opencode"
      ? t("ai.opencodeNoCli")
      : t(acp?.detail === "no-cli" ? "ai.codebuddyNoCli" : "ai.codebuddyNoWindow");
  const conversationLabel = (session: AcpConversation) =>
    [
      session.title.trim() || t("ai.conversationUntitled"),
      session.running ? t("ai.conversationRunning") : "",
      session.missing ? t("ai.conversationMissing") : "",
    ]
      .filter(Boolean)
      .join(" — ");
  const failure = (turn: { reason?: string | null; error?: string | null }) => {
    if (onAcp) {
      if (turn.reason === "session-gone")
        return t(engine === "opencode" ? "ai.opencodeSessionGone" : "ai.codebuddySessionGone");
      if (turn.reason === "folder-gone")
        return t(engine === "opencode" ? "ai.opencodeFolderGone" : "ai.codebuddyWindowGone");
      if (turn.reason === "no-session") return t("ai.conversationPickHint");
      if (turn.reason === "auth") return t("ai.opencodeAuth");
      return t("ai.failed", { error: turn.error ?? "" });
    }
    if (!turn.reason || turn.reason === "http")
      return t("ai.failed", { error: turn.error ?? "" });
    if (onRemote)
      return remoteAdvice(t, turn.reason, remote?.baseUrl ?? "", {
        problem: turn.error ?? undefined,
      });
    return serverAdvice(t, turn.reason, server.baseUrl);
  };

  // Sending with no model chosen would only come back as an error, so the
  // composer waits for one instead. CodeBuddy brings its own model; what it
  // needs is a window to answer, and a conversation that is free.
  const ready = onAcp
    ? acp?.available !== false && choice !== "" && !chosenRunning
    : onServer
      ? server.model !== ""
      : onRemote
        ? !!remote?.model
        : true;
  const engines: AiEngine[] = [
    ...(browserEngineAvailable() ? (["browser"] as const) : []),
    "server",
    ...(remoteEngineAvailable() ? (["remote"] as const) : []),
    // Offered whenever the host can carry ACP at all, unavailable included:
    // an option that disappears says nothing, while a selected one explains
    // itself ("no window has this folder open") right under the picker.
    ...(codebuddyEngineAvailable() ? (["codebuddy"] as const) : []),
    ...(opencodeEngineAvailable() ? (["opencode"] as const) : []),
  ];

  // The settings and the conversation take turns: open, the settings have the
  // whole panel (styles.css, .ai-chat:has(.ai-server[open])); this closes them.
  const settings = useRef<HTMLDivElement>(null);
  const backToConversation = () => {
    const details = settings.current?.querySelector<HTMLDetailsElement>(
      ":scope > details.ai-server",
    );
    if (!details) return;
    details.open = false;
    details.querySelector("summary")?.focus();
  };

  // What to ask, from the diagram on screen, while nothing has been asked.
  const kind = useGraphStore((s) => s.kind);
  const nodes = useGraphStore((s) => s.nodes);
  const suggested = useMemo(() => suggestions(kind, nodes), [kind, nodes]);
  const composer = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // The split above the input is the composer's own height handle, the way
  // the side divider is the panel's width handle: dragging up gives the input
  // more room, and double-click or Home/End puts it back to its CSS size.
  const [composerHeight, setComposerHeight] = useState<number | null>(loadComposerHeight);
  const [composerNow, setComposerNow] = useState(MIN_COMPOSER_HEIGHT);
  const [resizingComposer, setResizingComposer] = useState(false);
  const composerDrag = useRef<{ y: number; height: number } | null>(null);
  useEffect(() => {
    const el = composer.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setComposerNow(el.getBoundingClientRect().height),
    );
    observer.observe(el);
    setComposerNow(el.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!resizingComposer) return;
    document.body.classList.add("resizing-composer");
    return () => document.body.classList.remove("resizing-composer");
  }, [resizingComposer]);
  const composerMax = () => {
    const room = panel.current
      ? panel.current.clientHeight - MIN_THREAD_HEIGHT
      : MAX_COMPOSER_HEIGHT;
    return Math.max(MIN_COMPOSER_HEIGHT, Math.min(MAX_COMPOSER_HEIGHT, room));
  };
  const clampComposerHeight = (px: number) =>
    Math.round(Math.min(Math.max(px, MIN_COMPOSER_HEIGHT), composerMax()));
  const measuredComposer = () =>
    composer.current?.getBoundingClientRect().height ?? composerNow ?? MIN_COMPOSER_HEIGHT;
  const changeComposerHeight = (px: number | null) => {
    setComposerHeight(px);
    try {
      if (px === null) localStorage.removeItem(COMPOSER_STORAGE_KEY);
      else localStorage.setItem(COMPOSER_STORAGE_KEY, JSON.stringify({ height: px }));
    } catch {
      // Storage unavailable; the size still holds for this session.
    }
  };
  const onComposerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    composerDrag.current = { y: e.clientY, height: measuredComposer() };
    setResizingComposer(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onComposerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = composerDrag.current;
    if (!from) return;
    // Dragging upward grows the input; the conversation above gives up the room.
    changeComposerHeight(clampComposerHeight(from.height + (from.y - e.clientY)));
  };
  const endComposerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!composerDrag.current) return;
    composerDrag.current = null;
    setResizingComposer(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onComposerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const step = e.shiftKey ? 32 : 8;
      changeComposerHeight(
        clampComposerHeight(measuredComposer() + (e.key === "ArrowUp" ? step : -step)),
      );
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      changeComposerHeight(null);
    }
  };

  // The conversation, and whether it follows its own end. Reading back through
  // an earlier answer is a reason not to be dragged down by the next token, so
  // the follow only holds while the view is already at the bottom; asking a
  // new question puts it back, because the person who just asked is looking
  // for that answer.
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);
  useEffect(() => {
    const el = thread.current;
    if (!el) return;
    const follow = () => {
      // Nothing to follow while the settings have the panel (`display: none`):
      // the thread has no height then, and scrolling it would only lose the
      // place it was left at.
      if (!following.current || el.clientHeight === 0) return;
      el.scrollTop = el.scrollHeight;
    };
    // An answer arrives in steps that no single event announces: the words
    // stream, and the picture inside them is measured once it has been parsed,
    // which can land after the frame that would have scrolled to it. So the
    // boxes are watched as they grow — that catches the late measurement — and
    // a few frames of grace follow each render, which covers a growth
    // committed in the same frame as the scroll.
    const boxes = new ResizeObserver(follow);
    const observeBoxes = () => {
      for (const child of Array.from(el.children)) boxes.observe(child);
      follow();
    };
    const added = new MutationObserver(observeBoxes);
    added.observe(el, { childList: true });

    let size = -1;
    let steady = 0;
    let frame = requestAnimationFrame(function step() {
      follow();
      steady = el.scrollHeight === size ? steady + 1 : 0;
      size = el.scrollHeight;
      // A running turn can pause mid-sentence, so it counts as unfinished
      // until it is; once it is, a few quiet frames mean the answer is whole.
      const working = useGraphStore.getState().aiTurns.at(-1)?.state === "working";
      if (working || steady < 8) frame = requestAnimationFrame(step);
    });
    observeBoxes();

    return () => {
      boxes.disconnect();
      added.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [turns.length, working]);

  // Only 现有图 can send with an empty composer (默认 审稿); 新图 and 问答 wait
  // for the person's own words because an empty box cannot tell what they want.
  const defaultRequest = defaultRequestKey(promptMode);
  const canSend = ready && (request.trim() !== "" || defaultRequest !== undefined);
  const notReadyHint = ready
    ? undefined
    : chosenRunning
      ? t("ai.conversationBusy")
      : onAcp
        ? acp?.available === false
          ? acpUnavailable()
          : choice === ""
            ? t("ai.conversationPickHint")
            : acpUnavailable()
        : onRemote
          ? t("ai.remoteNeedsModel")
          : t("ai.serverNeedsModel");

  const run = () => {
    if (!canSend) return;
    const text = request.trim() || (defaultRequest ? t(defaultRequest) : "");
    if (!text) return;
    // The answer to this one belongs at the end of the conversation.
    following.current = true;
    // The document behind the request never changes hands here: the store
    // reads it at send time, so a follow-up edits the diagram on screen now.
    void send(text);
    setRequest("");
  };

  return (
    <div
      className="ai-panel ai-chat"
      ref={panel}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement;
        // The composer keeps its native menu (paste, spell-check). Only a
        // standing text selection in the conversation gets the extra item.
        if (target.closest("input, textarea, .context-menu")) return;
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return;
        const text = selection.toString();
        if (!text) return;
        const host = panel.current;
        if (
          !host ||
          !host.contains(selection.anchorNode) ||
          !host.contains(selection.focusNode)
        ) {
          return;
        }
        event.preventDefault();
        setSelectionMenu({ x: event.clientX, y: event.clientY, text });
      }}
    >
      <div className="ai-header">
        <button
          type="button"
          className="editor-action ai-new"
          title={t("ai.newHint")}
          disabled={working || turns.length === 0}
          onClick={clear}
        >
          {t("ai.new")}
        </button>
      </div>

      {onAcp && (
        <p className="ai-seed">
          {acp?.available
            ? engine === "opencode"
              ? t("ai.opencodeReady")
              : t("ai.codebuddyReady")
            : acpUnavailable()}
        </p>
      )}
      {onAcp && acp?.available && sessions?.folderOpen === false && sessions.folder && (
        <p className="ai-seed ai-seed--notice" role="status">
          {t("ai.codebuddyOtherProject", { folder: sessions.folder })}
        </p>
      )}

      {(onServer || onRemote) && (
        <div className="ai-settings" ref={settings}>
          {onServer && <ServerSettingsBlock disabled={working} />}
          {onRemote && <AiRemoteSettings disabled={working} />}
          <button
            type="button"
            className="editor-action ai-settings-done"
            onClick={backToConversation}
          >
            {t("ai.settingsDone")}
          </button>
        </div>
      )}

      {onBrowser && mode === "local" && modelStatus.state !== "idle" && (
        <div
          className={`ai-model-status ai-model-status--${modelStatus.state}`}
          role="status"
          data-device={modelStatus.state === "ready" ? modelStatus.device : undefined}
        >
          {modelStatus.state === "downloading" && (
            <span>
              {t("ai.downloading", {
                percent: modelStatus.percent === null ? "…" : String(modelStatus.percent),
              })}
              {modelStatus.file ? ` — ${modelStatus.file}` : ""}
            </span>
          )}
          {modelStatus.state === "warming" && <span>{t("ai.warming")}</span>}
          {modelStatus.state === "ready" && <span>{t("ai.ready")}</span>}
          {modelStatus.state === "error" && (
            <span className="ai-model-error">
              {t("ai.localError", { error: modelStatus.error })}
            </span>
          )}
        </div>
      )}

      {/* A tabstop, because it scrolls: with the settings open it can be a few
          lines tall, and the keyboard must be able to read past the fold.
          A region, not a log: a log would read every streamed token aloud. */}
      <div
        className="ai-thread"
        tabIndex={0}
        role="region"
        aria-label={t("ai.thread")}
        ref={thread}
        onScroll={(e) => {
          const el = e.currentTarget;
          const top = el.scrollTop;
          const gap = el.scrollHeight - top - el.clientHeight;
          // The follow itself grows scrollTop; a scroll event fired while the
          // answer is still laying out can see a gap larger than the slack,
          // and must not be mistaken for the person scrolling back. Only an
          // upward move stops the follow; reaching the bottom resumes it.
          if (top < lastTop.current - 1) {
            following.current = gap <= 24;
          } else if (gap <= 24) {
            following.current = true;
          }
          lastTop.current = top;
        }}
      >
        {turns.length === 0 && (
          <>
            <p className="ai-seed">{t("ai.seed")}</p>
            {/* A first request a click away, in the diagram's own words. */}
            <div className="ai-suggestions" role="group" aria-label={t("ai.suggestTitle")}>
              <p className="ai-suggestions-title">{t("ai.suggestTitle")}</p>
              {suggested.map((s) => {
                const text = t(s.key, s.params);
                return (
                  <button
                    key={text}
                    type="button"
                    className="ai-suggestion"
                    disabled={working || !ready}
                    onClick={() => {
                      setRequest(text);
                      composer.current?.focus();
                    }}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          </>
        )}
        {turns.map((turn) => (
          <div className="ai-turn" key={turn.id}>
            <div className="ai-bubble ai-user">{turn.request}</div>
            <div className={`ai-bubble ai-assistant ${turn.state}`}>
              {turn.state === "working" && (
                <p className="ai-status" role="status">
                  <span className="ai-spinner" aria-hidden="true" />
                  {t("ai.generating")}
                </p>
              )}
              {/* The answer: its words, and the diagrams it proposes — only
                  the whole one can be applied, and only when the person says so. */}
              {(turn.state === "working" ||
                turn.state === "done" ||
                turn.state === "stopped") &&
                turn.answer && <AnswerBody turn={turn} onZoom={setZoomed} />}
              {turn.state === "stopped" && (
                <p className="ai-status ai-status-stopped" role="status">
                  {t("ai.stopped")}
                </p>
              )}
              {turn.state === "error" && (
                <p className="ai-error">
                  {/* An error status is shown as the service gave it — its
                      own words say more than a generic line could. */}
                  {failure(turn)}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* The split between the conversation and the input: a real separator
          with a value, so the input can be resized from the keyboard too. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        className={`ai-composer-split${resizingComposer ? " dragging" : ""}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("ai.composerResize")}
        aria-valuenow={Math.round(composerNow)}
        aria-valuemin={MIN_COMPOSER_HEIGHT}
        aria-valuemax={Math.round(composerMax())}
        title={t("ai.composerResizeHint")}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
        tabIndex={0}
        onPointerDown={onComposerPointerDown}
        onPointerMove={onComposerPointerMove}
        onPointerUp={endComposerDrag}
        onPointerCancel={endComposerDrag}
        onDoubleClick={() => changeComposerHeight(null)}
        onKeyDown={onComposerKeyDown}
      />

      <div className="ai-composer">
        <textarea
          ref={composer}
          className="ai-request"
          rows={2}
          style={composerHeight === null ? undefined : { height: composerHeight }}
          value={request}
          placeholder={t(MODE_PLACEHOLDER_KEYS[promptMode])}
          title={notReadyHint}
          disabled={working || !ready}
          onChange={(e) => setRequest(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              run();
            }
          }}
        />
        <div className="ai-composer-bar">
          <div className="ai-composer-modes">
            <label className="ai-model">
              <select
                value={promptMode}
                aria-label={t("ai.mode")}
                disabled={working}
                onChange={(e) => setPromptMode(e.target.value as PromptMode)}
              >
                {PROMPT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`prompt.mode.${m}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!insideCodeBuddy && (engines.length > 1 || onBrowser) && (
            <div className="ai-composer-engines">
              {engines.length > 1 && (
                <label className="ai-model">
                  <select
                    value={engine}
                    aria-label={t("ai.engine")}
                    disabled={working}
                    onChange={(e) => setEngine(e.target.value as AiEngine)}
                  >
                    {engines.includes("browser") && (
                      <option value="browser">{t("ai.engineBrowser")}</option>
                    )}
                    <option value="server">{t("ai.engineServer")}</option>
                    {engines.includes("remote") && (
                      <option value="remote">{t("ai.engineRemote")}</option>
                    )}
                    {engines.includes("codebuddy") && (
                      <option value="codebuddy">{t("ai.engineCodebuddy")}</option>
                    )}
                    {engines.includes("opencode") && (
                      <option value="opencode">{t("ai.engineOpencode")}</option>
                    )}
                  </select>
                </label>
              )}
              {onBrowser && (
                <label className="ai-model">
                  <select
                    value={model}
                    aria-label={t("ai.model")}
                    disabled={working}
                    onChange={(e) => setModel(e.target.value as AiModel)}
                  >
                    <option value="qwen2.5-coder-0.5b">{t("ai.modelSmall")}</option>
                    <option value="qwen2.5-coder-1.5b">{t("ai.modelLarge")}</option>
                  </select>
                </label>
              )}
            </div>
          )}
          {onAcp && acp?.available && (
            <div className="ai-composer-conversation">
              <label className="ai-model">
                <select
                  value={choice}
                  aria-label={t("ai.conversation")}
                  disabled={working || listing}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="" disabled>
                    {t("ai.conversationPick")}
                  </option>
                  {(sessions?.projects ?? []).map((project) => (
                    <optgroup key={project.folder} label={project.name}>
                      {project.sessions.length === 0 ? (
                        <option value={`empty:${project.folder}`} disabled>
                          {t("ai.conversationEmpty")}
                        </option>
                      ) : (
                        project.sessions.map((session) => (
                          <option
                            key={session.sessionId}
                            value={session.sessionId}
                            disabled={session.running && session.sessionId !== choice}
                          >
                            {conversationLabel(session)}
                          </option>
                        ))
                      )}
                    </optgroup>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="editor-action"
                title={t("ai.conversationRefresh")}
                aria-label={t("ai.conversationRefresh")}
                disabled={working || listing}
                onClick={() => void loadSessions()}
              >
                ↻
              </button>
            </div>
          )}
          <div className="ai-composer-send">
            {working ? (
              <button
                type="button"
                className="primary ai-send"
                title={t("ai.cancelHint")}
                onClick={cancel}
              >
                {t("ai.cancel")}
              </button>
            ) : (
              <button
                type="button"
                className="primary ai-send"
                title={t("ai.sendHint")}
                disabled={!canSend}
                onClick={run}
              >
                {t("ai.send")}
              </button>
            )}
          </div>
        </div>
      </div>
      {selectionMenu && (
        <SelectionMenu
          menu={selectionMenu}
          onClose={() => setSelectionMenu(null)}
          onSelectAll={() => {
            const host = panel.current;
            if (!host) return;
            const range = document.createRange();
            range.selectNodeContents(host);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
          }}
        />
      )}
      {zoomed && (
        <div
          className="ai-preview-expanded"
          role="dialog"
          aria-label={t("ai.previewEnlarge", { part: zoomed.label })}
        >
          <div className="ai-preview-expanded-bar">
            <span>{zoomed.label}</span>
            <button
              type="button"
              className="editor-action"
              ref={zoomClose}
              onClick={() => setZoomed(null)}
            >
              {t("ai.previewClose")}
            </button>
          </div>
          <div className="ai-preview-expanded-canvas">
            <CanvasPreview code={zoomed.code} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Where the local server is and which of its models to use, folded away once
 * a model is chosen: the setting is made once and then the conversation is
 * the point. The connection is checked as soon as the block opens and on
 * every preset, so the model list is never typed by hand and a refusal is
 * explained before a request is ever sent.
 */
/**
 * One answer: its words, the local part it highlights for comparison, and the
 * whole document it proposes.
 *
 * Both pictures are drawn with the editor's own components, so what is shown
 * is the picture the person would get — read-only, because accepting it is
 * their edit to make. Clicking a picture opens it large inside the panel,
 * beside the canvas it would change. Only the whole document has an Apply
 * button: pressing it replaces the drawing in one recorded edit, so undo still
 * takes it back; the local picture is only ever a reference.
 */
function AnswerBody({
  turn,
  onZoom,
}: {
  turn: AiTurn;
  onZoom: (preview: { code: string; label: string }) => void;
}) {
  const { prose, local, code } = useMemo(() => splitAnswer(turn.answer), [turn.answer]);
  const apply = useGraphStore((s) => s.aiApply);
  const t = useT();
  const [whole, setWhole] = useState<{ code: string; ok: boolean } | null>(null);
  const wholeReadable = whole?.code === code ? whole.ok : false;
  const canApply = turn.state === "done" && !!code && wholeReadable;
  // Opening the suggestion on the canvas is the one move that keeps it: its
  // own new document, so the diagram it answers — and its tab — are left
  // where they were. That document becomes the active one, so the next turn
  // is asked about this drawing, not the first.
  const openOnCanvas = () => {
    if (code) void createDocFromCode(code);
  };
  return (
    <div className="ai-answer">
      {prose && <p className="ai-answer-prose">{prose}</p>}
      {local && (
        <div className="ai-answer-part ai-answer-part--local">
          <p className="ai-answer-label">{t("ai.answerLocal")}</p>
          <pre className="ai-answer-code">{local}</pre>
          <div
            className="ai-answer-preview"
            role="button"
            tabIndex={0}
            title={t("ai.previewHint")}
            aria-label={t("ai.previewEnlarge", { part: t("ai.answerLocal") })}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest(".react-flow__controls")) return;
              onZoom({ code: local, label: t("ai.answerLocal") });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onZoom({ code: local, label: t("ai.answerLocal") });
              }
            }}
          >
            <CanvasPreview code={local} doubleClickZoom={false} />
          </div>
        </div>
      )}
      {code && (
        <div className="ai-answer-part ai-answer-part--whole">
          <p className="ai-answer-label">{t("ai.answerGlobal")}</p>
          <pre className="ai-answer-code">{code}</pre>
          <div
            className="ai-answer-preview"
            role="button"
            tabIndex={0}
            title={t("ai.previewHint")}
            aria-label={t("ai.previewEnlarge", { part: t("ai.answerGlobal") })}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest(".react-flow__controls")) return;
              onZoom({ code, label: t("ai.answerGlobal") });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onZoom({ code, label: t("ai.answerGlobal") });
              }
            }}
          >
            <CanvasPreview
              code={code}
              doubleClickZoom={false}
              onStatus={(ok) => setWhole({ code, ok })}
            />
          </div>
          <div className="ai-answer-actions">
            <button
              type="button"
              className="primary ai-apply"
              disabled={!canApply}
              title={!wholeReadable ? t("ai.applyBroken") : t("ai.applyHint")}
              onClick={() => void apply(turn.id)}
            >
              {t("ai.apply")}
            </button>
            <button type="button" className="editor-action" onClick={openOnCanvas}>
              {t("ai.openAsNew")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The context menu shown over a selection in the AI panel.
 *
 * Browsers do not let a page append to the native context menu, so the two
 * actions that matter from it stay here — copy and select all — with the new
 * search action beside them.
 */
function SelectionMenu({
  menu,
  onClose,
  onSelectAll,
}: {
  menu: { x: number; y: number; text: string };
  onClose: () => void;
  onSelectAll: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const t = useT();

  useEffect(() => {
    const restoreTo = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    return () => restoreTo?.focus?.();
  }, []);

  useEffect(() => {
    const onDown = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("wheel", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("wheel", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const copyText = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(menu.text).catch(() => {
        try {
          document.execCommand("copy");
        } catch {
          // Clipboard permissions may be withheld; the search still works.
        }
      });
    } else {
      try {
        document.execCommand("copy");
      } catch {
        // See above.
      }
    }
  };

  const copyAndClose = () => {
    copyText();
    onClose();
  };

  // Copy the words, fill the Mermaid code search box with them unchanged,
  // open the dock if it was collapsed, and search.
  const searchSource = () => {
    copyText();
    useLayoutStore.getState().setCodeOpen(true);
    useCodeSearch.getState().setQuery(menu.text);
    useCodeSearch.getState().requestFocus();
    onClose();
  };

  const items: Array<{ label: string; action: () => void }> = [
    { label: t("menu.copy"), action: copyAndClose },
    {
      label: t("shortcuts.selectAll"),
      action: () => {
        onSelectAll();
        onClose();
      },
    },
    { label: t("menu.searchMermaid"), action: searchSource },
  ];

  return (
    <div
      ref={ref}
      className="context-menu"
      style={{
        left: Math.max(0, Math.min(menu.x, window.innerWidth - 200)),
        top: Math.max(0, Math.min(menu.y, window.innerHeight - 120)),
      }}
      role="menu"
      aria-label={t("menu.selectionActions")}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        if (buttons.length === 0) return;
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : event.key === "ArrowDown"
                ? (at + 1) % buttons.length
                : (at - 1 + buttons.length) % buttons.length;
        buttons[next].focus();
      }}
    >
      {items.map((item, index) => (
        <button
          key={item.label}
          className="context-item"
          role="menuitem"
          ref={index === 0 ? firstRef : undefined}
          onClick={item.action}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Check the local server — through the host when there is one, which has no
 * CORS to satisfy, and directly from the page otherwise. Only ever a loopback
 * address: the local engine must not become a way to reach anything else.
 */
async function probeLocal(server: ServerSettings): Promise<Reachability> {
  const ai = hostAi();
  if (!ai || !isLocalUrl(server.baseUrl)) return probeServer(server);
  await hostSynced();
  const result = await ai.probe(LOCAL_CONNECTION_ID);
  return result.state === "invalid" || result.state === "vault"
    ? { state: "not-local" }
    : result;
}

function ServerSettingsBlock({ disabled }: { disabled: boolean }) {
  const server = useAiEngine((s) => s.server);
  const setServer = useAiEngine((s) => s.setServer);
  const [address, setAddress] = useState(server.baseUrl);
  // Starts as "checking": the block checks the saved address as it opens.
  const [result, setResult] = useState<Reachability | "checking">("checking");
  const t = useT();

  const check = async (baseUrl: string) => {
    setResult("checking");
    setResult(await probeLocal({ ...useAiEngine.getState().server, baseUrl }));
  };

  useEffect(() => {
    let live = true;
    void probeLocal(useAiEngine.getState().server).then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, []);

  const commitAddress = (baseUrl: string) => {
    const trimmed = baseUrl.trim();
    setAddress(trimmed);
    if (trimmed === server.baseUrl) return;
    setServer({ baseUrl: trimmed, model: "" });
    void check(trimmed);
  };

  const models = result !== "checking" && result.state === "ok" ? result.models : [];
  // A model chosen earlier stays selectable even if the server does not list
  // it right now (not loaded yet, server still starting).
  const options =
    server.model && !models.includes(server.model) ? [server.model, ...models] : models;
  // A model the server only relays to a cloud service is still offered —
  // choosing it is the person's call — but never without saying so, because
  // "the diagram stays on this computer" would then be untrue.
  const remote = result !== "checking" && result.state === "ok" ? result.remote : [];
  const isCloud = (id: string) => remote.includes(id) || /[-:]cloud$/i.test(id);

  return (
    <details className="ai-server" open={!server.model}>
      <summary>
        {t("ai.serverSummary", { model: server.model || t("ai.serverNoModel") })}
      </summary>
      <p className="ai-server-hint">{t("ai.serverHint")}</p>
      <div className="ai-server-presets">
        {(Object.keys(SERVER_PRESETS) as ServerPreset[]).map((key) => (
          <button
            key={key}
            type="button"
            className="editor-action"
            aria-pressed={presetOf(server.baseUrl) === key}
            disabled={disabled}
            onClick={() => commitAddress(SERVER_PRESETS[key].baseUrl)}
          >
            {SERVER_PRESETS[key].label}
          </button>
        ))}
      </div>
      <label className="ai-server-field">
        {t("ai.serverAddress")}
        <input
          type="url"
          value={address}
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => setAddress(e.target.value)}
          onBlur={(e) => commitAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitAddress(e.currentTarget.value);
          }}
        />
      </label>
      <label className="ai-server-field">
        {t("ai.serverModel")}
        <select
          value={server.model}
          aria-label={t("ai.serverModel")}
          disabled={disabled || options.length === 0}
          onChange={(e) => setServer({ model: e.target.value })}
        >
          <option value="" disabled>
            {t("ai.serverPickModel")}
          </option>
          {options.map((id) => (
            <option key={id} value={id}>
              {isCloud(id) ? t("ai.serverCloudTag", { model: id }) : id}
            </option>
          ))}
        </select>
      </label>
      {server.model && isCloud(server.model) && (
        <p className="ai-server-status ai-server-cloud" role="note">
          {t("ai.serverCloudWarning")}
        </p>
      )}
      <div className="ai-server-check">
        <button
          type="button"
          className="editor-action"
          disabled={disabled || result === "checking"}
          onClick={() => void check(server.baseUrl)}
        >
          {result === "checking" ? t("ai.serverChecking") : t("ai.serverCheck")}
        </button>
        {result !== "checking" && (
          <p
            className={`ai-server-status ai-server-status--${result.state}`}
            role="status"
            data-state={result.state}
          >
            {result.state === "ok"
              ? result.models.length > 0
                ? t("ai.serverOk", { count: result.models.length })
                : t("ai.serverOkEmpty")
              : serverAdvice(
                  t,
                  result.state,
                  server.baseUrl,
                  result.state === "http" ? result.status : undefined,
                )}
          </p>
        )}
      </div>
    </details>
  );
}
