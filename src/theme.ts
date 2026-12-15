import { create } from "zustand";
import { setResolvedTheme } from "./edgeTheme";
import { inWebview, isEmbedded } from "./host";

export type ThemeChoice = "dark" | "light" | "system";
type Resolved = "dark" | "light";

const KEY = "graph:theme";

/**
 * The host's theme, when the host announces it on the document body — VS Code
 * puts `vscode-light` / `vscode-dark` there for every webview and swaps them
 * as the editor's theme changes.
 */
export function hostTheme(): Resolved | null {
  if (typeof document === "undefined" || !document.body) return null;
  const classes = document.body.classList;
  if (classes.contains("vscode-light") || classes.contains("vscode-high-contrast-light")) {
    return "light";
  }
  if (classes.contains("vscode-dark") || classes.contains("vscode-high-contrast")) {
    return "dark";
  }
  return null;
}

function systemTheme(): Resolved {
  const host = inWebview() ? hostTheme() : null;
  if (host) return host;
  try {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function resolve(choice: ThemeChoice): Resolved {
  return choice === "system" ? systemTheme() : choice;
}

interface ThemeState {
  choice: ThemeChoice;
  resolved: Resolved;
  setTheme: (choice: ThemeChoice) => void;
  /** Re-resolve (used when the OS theme changes under "system"). */
  sync: () => void;
}

/**
 * The theme to start from. A saved choice wins. Without one Mermaid-AI starts
 * dark, except when a page embeds it in an iframe (`?embed=1`) or inside a VS
 * Code webview: there it starts from "system", because inside an iframe
 * `prefers-color-scheme` answers with the framing page's `color-scheme`, not
 * the OS's, and a webview announces its editor theme on `document.body`.
 * "System" then follows the host's theme, light or dark, and changes with it
 * while the editor is open.
 */
export function initialChoice(stored: string | null, framed: boolean): ThemeChoice {
  if (stored === "light" || stored === "dark" || stored === "system") return stored;
  return framed ? "system" : "dark";
}

function loadChoice(): ThemeChoice {
  const framed = isEmbedded();
  try {
    return initialChoice(localStorage.getItem(KEY), framed);
  } catch {
    return initialChoice(null, framed);
  }
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  choice: loadChoice(),
  resolved: resolve(loadChoice()),

  setTheme: (choice) => {
    try {
      localStorage.setItem(KEY, choice);
    } catch {
      // best-effort
    }
    set({ choice, resolved: resolve(choice) });
  },

  sync: () => set({ resolved: resolve(get().choice) }),
}));

// Keep the DOM attribute in lockstep so CSS variables switch, and tell
// `edgeTheme` which palette is in force — it holds no store, so the store has
// to push. Set once at module load as well, since the first parse can happen
// before anything has changed.
setResolvedTheme(useThemeStore.getState().resolved);
useThemeStore.subscribe((s) => {
  document.documentElement.dataset.theme = s.resolved;
  setResolvedTheme(s.resolved);
});

// `edgeColors` moved to `./edgeTheme`, which holds no store. It was reached by
// `parseDiagram`, and a store in the parse path is Zustand in `mermaid-ai-render`.
// The store still decides the answer — it pushes it now instead of being asked.
export { edgeColors } from "./edgeTheme";
