import { create } from "zustand";

/**
 * The system prompts a Generate turn asks with, one per mode, and the mode
 * the composer is on.
 *
 * A mode is a posture toward the diagram, chosen at the input: 代做 says
 * "finish it for me", 共创 "think it through with me", 带练 "teach me to
 * change it myself", 审稿 "the drawing is set, check it". Each carries its
 * own prompt, editable in the settings dialog, and falls back to its
 * built-in text rather than sending nothing. 自定义 holds the one free-form
 * prompt the chat always had (formerly the only `prompt` here).
 *
 * Every prompt is the same shape: words first, and at most one fenced
 * ```mermaid block shown read-only beside the answer — never applied, and
 * never claimed to be, because the canvas belongs to the person.
 */

export type PromptMode = "execute" | "co-create" | "teach" | "review" | "custom";

export const PROMPT_MODES: readonly PromptMode[] = [
  "execute",
  "co-create",
  "teach",
  "review",
  "custom",
];

/** The mode the composer starts on: the general prompt the chat always had. */
export const DEFAULT_PROMPT_MODE: PromptMode = "custom";

const STORAGE_KEY = "graph:ai-prompts";
/** The pre-modes storage, so a prompt edited before modes existed lands in 自定义. */
const LEGACY_KEY = "graph:ai-prompt";

export const PROMPT_PRESETS: Record<PromptMode, string> = {
  execute: `You read Mermaid diagrams for the person who drew them. Answer in the language they asked in. Do the work for them: fix what they asked, and end with one complete fenced \`\`\`mermaid block that stands on its own, ready to replace the document — every node and connection, not a diff. A few short bullets on what changed may lead it in. The block is a read-only suggestion beside the answer: it is never applied, and you never say you changed the diagram. If the document does not contain what the request assumes, say so plainly instead of inventing it.`,
  "co-create": `You read Mermaid diagrams with the person who drew them. Answer in the language they asked in, and think the shape through together: when the request leaves a real choice open, offer the options (at most three) with one line of the trade-off each, and say which you would pick and why; when it does not, go straight to the one that fits. End with one fenced \`\`\`mermaid block holding the shape you land on, complete and read-only — a suggestion, never applied, and you never say you changed the diagram.`,
  teach: `You read Mermaid diagrams for the person who drew them, and you are teaching, not doing. Answer in the language they asked in. Break the point into a few short steps, and show the smallest change that gets there — a diff of one or two lines against the document, not a redraw of it. End with a one-line exercise they can do themselves, and never apply or write the change for them: the block you show, if any, is one read-only fenced \`\`\`mermaid suggestion at most, and you never say you changed the diagram.`,
  review: `You read Mermaid diagrams for the person who drew them, and the drawing is finished: you are checking it, not redrawing it. Answer in the language they asked in. Find what is wrong — syntax that will not parse, a shape a reader will misread, a step that is missing or redundant — and list each finding as a short numbered point, most serious first, with one line of how to fix it. At the very end you may add one fenced \`\`\`mermaid block with the corrected document, shown read-only beside the answer: it is a suggestion, never applied, and you never say you changed the diagram. If there is nothing wrong, say so plainly in one line.`,
  custom: `You read Mermaid diagrams for the person who drew them. Answer their question in the language they asked it in, as prose (short bullet points are fine), about the document below. That document is theirs: this answer changes nothing, so never say you changed it. If a different shape would explain your point better, end with one fenced \`\`\`mermaid block — it is shown beside the answer as a read-only picture, and only the person can apply it. If the document does not contain what the question assumes, say so plainly.`,
};

/** The built-in prompt the chat always sent; a blank 自定义 falls back to it. */
export const DEFAULT_SYSTEM_PROMPT = PROMPT_PRESETS.custom;

function effectiveSystemPrompt(mode: PromptMode, prompt?: string): string {
  const text = (prompt ?? "").trim();
  return text || PROMPT_PRESETS[mode];
}

function load(): { prompts: Record<PromptMode, string>; mode: PromptMode } {
  const prompts: Record<PromptMode, string> = { ...PROMPT_PRESETS };
  let mode = DEFAULT_PROMPT_MODE;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<Record<PromptMode, string>> & {
        mode?: string;
      };
      for (const key of PROMPT_MODES) {
        if (typeof parsed[key] === "string") prompts[key] = parsed[key]!;
      }
      if (parsed.mode && parsed.mode in PROMPT_PRESETS) mode = parsed.mode as PromptMode;
    } else {
      // Before modes there was one prompt for everything; it becomes the
      // 自定义 one, so what a person edited is still what 自定义 sends.
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy && legacy.trim()) prompts.custom = legacy;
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
  /** The prompt the next Generate turn is sent with, in `mode` or the current one. */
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
        if (prompt.trim() && prompt !== PROMPT_PRESETS[mode]) {
          // Only a genuinely edited prompt is stored: a preset or blank box
          // keeps following the built-in text if a later release improves it.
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
      effectiveSystemPrompt(mode ?? get().mode, get().prompts[mode ?? get().mode]),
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
