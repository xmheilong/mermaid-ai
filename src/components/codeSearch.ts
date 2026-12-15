import { create } from "zustand";

/** One literal search hit in the Mermaid source. */
export interface CodeMatch {
  from: number;
  to: number;
}

/**
 * Every non-overlapping occurrence of `query` in `doc`, in document order.
 *
 * The query is matched literally and case-insensitively: the search box is for
 * finding text in the source, not for writing regular expressions. Escaping
 * keeps characters such as `[`, `.` and `-->` meaningful as text.
 */
export function findMatches(doc: string, query: string): CodeMatch[] {
  if (!query) return [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  const matches: CodeMatch[] = [];
  let hit: RegExpExecArray | null;
  while ((hit = pattern.exec(doc)) !== null) {
    // A zero-length match cannot advance the lastIndex on its own.
    if (hit[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    matches.push({ from: hit.index, to: hit.index + hit[0].length });
  }
  return matches;
}

interface CodeSearchState {
  query: string;
  replacement: string;
  replaceOpen: boolean;
  /** Index into the current matches; clamped wherever it is read. */
  current: number;
  /** Incremented when something outside the box asks for its focus. */
  focusSeq: number;
  setQuery: (query: string) => void;
  setReplacement: (replacement: string) => void;
  setReplaceOpen: (open: boolean) => void;
  setCurrent: (current: number) => void;
  requestFocus: () => void;
  clear: () => void;
}

/**
 * The state of the code dock's find/replace strip.
 *
 * A store rather than component state because the AI panel's context menu
 * works the box from outside the code dock — filling it, opening the dock if
 * needed and asking that the first hit be shown.
 */
export const useCodeSearch = create<CodeSearchState>((set, get) => ({
  query: "",
  replacement: "",
  replaceOpen: false,
  current: 0,
  focusSeq: 0,
  setQuery: (query) => set({ query, current: 0 }),
  setReplacement: (replacement) => set({ replacement }),
  setReplaceOpen: (replaceOpen) => set({ replaceOpen }),
  setCurrent: (current) => set({ current }),
  requestFocus: () => set({ focusSeq: get().focusSeq + 1 }),
  clear: () => set({ query: "", current: 0 }),
}));
