import { create } from "zustand";
import type { MessageKey } from "../i18n";

/**
 * The system prompts a Generate turn asks with, one per work mode, and the mode
 * the composer is on.
 *
 * A mode is what the person is doing with the canvas, not a posture the model
 * should perform: 新图 draws a new diagram without reading the current one,
 * 现有图 works on the current diagram (change / explain / review / teach as the
 * request asks), and 问答 runs the person's own prompt with no diagram attached.
 * Each mode carries its own prompt, editable in the settings dialog. New and
 * Current start on their built-in text; Q&A starts empty, and a cleared prompt
 * sends no system text at all rather than falling back to a preset.
 *
 * Every prompt is the same shape: words first, then at most two fenced
 * ```mermaid blocks — a local one showing only the affected part, and last
 * the whole document. Both are shown read-only; only the whole block carries
 * an Apply button and only the person can press it, so the canvas stays theirs.
 */

export type PromptMode = "create" | "optimize" | "qa";

export const PROMPT_MODES: readonly PromptMode[] = ["create", "optimize", "qa"];

/** The mode the composer starts on: work on the document the chat always saw. */
export const DEFAULT_PROMPT_MODE: PromptMode = "optimize";

/** The modes stored before the three-mode split; their edits fold into the new ones. */
const LEGACY_MODES: Record<string, PromptMode> = {
  execute: "optimize",
  "co-create": "optimize",
  teach: "optimize",
  review: "optimize",
  custom: "qa",
};

const STORAGE_KEY = "graph:ai-prompts";
/** The pre-modes storage, so a prompt edited before modes existed lands in 问答. */
const LEGACY_KEY = "graph:ai-prompt";

export const PROMPT_PRESETS: Record<PromptMode, string> = {
  create: `You help the person draw a Mermaid diagram from scratch. Answer in the language they asked in. There is no existing document to edit. If the request is clear enough, return one complete fenced \`\`\`mermaid block that stands on its own; a few short notes may lead it in. If the request is too vague or leaves a key choice open (diagram type, scope, direction), ask one focused question or offer at most three options with one line of trade-off each and your pick; wait for the answer instead of guessing. Each turn in this mode starts from scratch with no document; if the request refers to an earlier diagram, say plainly that the diagram needs to be opened in 现有图 first. The whole block is a read-only suggestion: only the person can apply it, it is never applied by you, and you never say you changed the diagram. If you show no diagram, show no block.`,
  optimize: `You read Mermaid diagrams for the person who drew them and improve the current document. Answer in the language they asked in. Interpret the request as one of these intents:
- Change/fix: apply the requested change directly; if a real choice is open, offer at most three options with one line of trade-off each, say which you would pick and why, and wait before drawing.
- Explain: answer about the current diagram without changing it; show no block unless a different shape is needed to make the point.
- Review: check without redrawing. Report one finding per reply, most serious first, and wait for the person. Levels, first applicable wins: 1 blocker (does not parse or stand: parse/structure error, broken link, missing or redundant step, direction or logic contradicting the diagram's own text/edges); 2 ambiguity (diagram stands but can be read two ways: ambiguous label/arrow/role, or naming conflict leaving the referent unclear); 3 polish (meaning is clear, only unpolished: non-ambiguous naming inconsistency, overlong labels, layout/style). Only list all remaining findings when explicitly asked 「看全部 / 一次看完 / 总结 / review all」. Finding format: where (quote node/edge); level; why wrong or misleading (one line); smallest fix (one line; if real choice, up to three options with trade-offs and your pick). End with exactly one question: apply this fix / skip and see next / go to next item.
- Teach: break the point into a few short steps and show only the smallest diff; end with a one-line exercise the person can do themselves.
When showing a change, give exactly two fenced \`\`\`mermaid blocks: first a local block with only the touched part, then last the complete document as one block. Both are read-only suggestions; only the whole block has an Apply button, only the person can press it, it is never applied by you, and you never say you changed the diagram. If no change is needed, say so and show no block. If the document lacks what the request assumes, say so plainly.`,
  qa: "",
};

/** The built-in fallback when no prompt was chosen; 现有图 sees the open document. */
export const DEFAULT_SYSTEM_PROMPT = PROMPT_PRESETS.optimize;

/** Only 现有图 reads the open diagram; 新图 ignores it and 问答 has none. */
export function modeAttachesDiagram(mode: PromptMode): boolean {
  return mode === "optimize";
}

/** Each mode's fixed composer placeholder; nothing about runtime state changes it. */
export const MODE_PLACEHOLDER_KEYS: Record<PromptMode, MessageKey> = {
  create: "ai.modePlaceholder.create",
  optimize: "ai.modePlaceholder.optimize",
  qa: "ai.modePlaceholder.qa",
};

/**
 * The request an empty composer sends on Enter / Send. Only 现有图 has one
 * (审稿), because the other modes cannot know what the user wants to draw or ask.
 */
export const DEFAULT_REQUEST_KEYS: Partial<Record<PromptMode, MessageKey>> = {
  optimize: "ai.modeInput.optimize",
};

export function defaultRequestKey(mode: PromptMode): MessageKey | undefined {
  return DEFAULT_REQUEST_KEYS[mode];
}

function effectiveSystemPrompt(prompt?: string): string {
  return (prompt ?? "").trim();
}

function load(): { prompts: Record<PromptMode, string>; mode: PromptMode } {
  const prompts: Record<PromptMode, string> = { ...PROMPT_PRESETS };
  let mode = DEFAULT_PROMPT_MODE;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<
        Record<PromptMode, string> & { mode?: string; custom?: string }
      >;
      for (const key of PROMPT_MODES) {
        if (typeof parsed[key] === "string") prompts[key] = parsed[key]!;
      }
      // The old free-form prompt is what 问答 became; keep the person's text.
      if (typeof parsed.qa !== "string" && typeof parsed.custom === "string") {
        prompts.qa = parsed.custom;
      }
      if (parsed.mode && parsed.mode in PROMPT_PRESETS) {
        mode = parsed.mode as PromptMode;
      } else if (parsed.mode && parsed.mode in LEGACY_MODES) {
        mode = LEGACY_MODES[parsed.mode]!;
      }
    } else {
      // Before modes there was one prompt for everything; it becomes the
      // 问答 one, so what a person edited is still what they send.
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy && legacy.trim()) prompts.qa = legacy;
    }
  } catch {
    // Storage unavailable; the built-ins still answer.
  }
  return { prompts, mode };
}

interface PromptState {
  /** Every mode's prompt: the preset, or the person's edited text. */
  prompts: Record<PromptMode, string>;
  /** The mode the next Generate turn asks with. */
  mode: PromptMode;
  /**
   * The text in the settings editor before "Save". In the store, not
   * component state: the editor is mounted only while shown, and a
   * `useState` here would forget a half-typed prompt on every switch.
   */
  draft: string;
  setMode: (mode: PromptMode) => void;
  setDraft: (text: string) => void;
  /** Put the person's text into `mode`'s prompt, and remember it. */
  setPrompt: (mode: PromptMode, prompt: string) => void;
  /** Put `mode`'s built-in prompt back and stop persisting an override. */
  resetPrompt: (mode: PromptMode) => void;
  /** The prompt the next Generate turn is sent with, in `mode` or the current one (empty = none). */
  effectivePrompt: (mode?: PromptMode) => string;
}

export const useAiPrompt = create<PromptState>((set, get) => {
  const initial = load();
  return {
    prompts: initial.prompts,
    mode: initial.mode,
    draft: initial.prompts[initial.mode],
    setMode: (mode) => {
      // The editor starts on the mode's own prompt, so switching modes does
      // not carry one mode's text into another's box.
      set({ mode, draft: get().prompts[mode] });
      try {
        const parsed = readStored();
        parsed.mode = mode;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        // Storage unavailable; the choice still holds for this session.
      }
    },
    setDraft: (draft) => set({ draft }),
    setPrompt: (mode, prompt) => {
      set({ prompts: { ...get().prompts, [mode]: prompt }, draft: prompt });
      try {
        if (prompt !== PROMPT_PRESETS[mode]) {
          // Any text unlike the preset is stored, including an empty box: a
          // cleared prompt must keep sending nothing after a reload, not fall
          // back to the built-in text.
          const parsed = readStored();
          parsed[mode] = prompt;
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        } else {
          const parsed = readStored();
          delete parsed[mode];
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        }
      } catch {
        // Storage unavailable; the edit still holds for this session.
      }
    },
    resetPrompt: (mode) => get().setPrompt(mode, PROMPT_PRESETS[mode]),
    effectivePrompt: (mode) =>
      effectiveSystemPrompt(get().prompts[mode ?? get().mode]),
  };
});

/**
 * The stored record: one key per edited mode, and `mode` the composer's last
 * choice. Read whole and written whole, so one field's write never erases
 * another's — a mode choice must not drop an edited prompt and back.
 */
function readStored(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // Storage unavailable.
  }
  return {};
}
