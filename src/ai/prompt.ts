import { create } from "zustand";

/**
 * The system prompt a Generate turn asks with, and what it is when nobody has
 * changed it.
 *
 * The default is the answering contract the chat has always used (formerly a
 * private constant in `explain.ts`): the diagram is the person's, the answer is
 * prose about it, and at most one `mermaid` block is shown read-only beside the
 * answer. The prompt tab shows this text to edit, a "Default" button puts it
 * back, and an empty custom prompt falls back to it rather than sending nothing.
 */
export const DEFAULT_SYSTEM_PROMPT = `You read Mermaid diagrams for the person who drew them. Answer their question in the language they asked it in, as prose (short bullet points are fine), about the document below. That document is theirs: this answer changes nothing, so never say you changed it. If a different shape would explain your point better, end with one fenced \`\`\`mermaid block — it is shown beside the answer as a read-only picture, and only the person can apply it. If the document does not contain what the question assumes, say so plainly.`;

const STORAGE_KEY = "graph:ai-prompt";

/** What a turn asks with: the person's text, or the built-in default when blank. */
export function effectiveSystemPrompt(prompt: string): string {
  return prompt.trim() ? prompt : DEFAULT_SYSTEM_PROMPT;
}

function load(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && stored.trim() ? stored : DEFAULT_SYSTEM_PROMPT;
  } catch {
    return DEFAULT_SYSTEM_PROMPT;
  }
}

interface PromptState {
  /** The edited system prompt; equals the default until the person changes it. */
  prompt: string;
  /**
   * The text in the editor before "Save". In the store, not component state:
   * the Prompt tab is mounted only while shown, so a `useState` here would
   * forget a half-typed prompt on every switch to another tab and back.
   */
  draft: string;
  setDraft: (text: string) => void;
  setPrompt: (prompt: string) => void;
  /** Put the built-in prompt back and stop persisting an override. */
  resetPrompt: () => void;
  /** The prompt the next Generate turn is sent with. */
  effectivePrompt: () => string;
}

export const useAiPrompt = create<PromptState>((set, get) => ({
  prompt: load(),
  draft: load(),
  setDraft: (draft) => set({ draft }),
  setPrompt: (prompt) => {
    set({ prompt });
    try {
      // Only a genuinely custom prompt is stored: a default or blank editor
      // keeps following the built-in text if a later release improves it.
      if (prompt.trim() && prompt !== DEFAULT_SYSTEM_PROMPT) {
        localStorage.setItem(STORAGE_KEY, prompt);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Storage unavailable; the edit still holds for this session.
    }
  },
  resetPrompt: () => get().setPrompt(DEFAULT_SYSTEM_PROMPT),
  effectivePrompt: () => effectiveSystemPrompt(get().prompt),
}));
