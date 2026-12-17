import { create } from "zustand";

/**
 * Drawer state for narrow viewports, visibility for wide ones, and the width
 * of the side panel.
 *
 * The three-panel layout is fixed-width (170px palette + canvas + 380px side
 * panel), which leaves nothing for the canvas below roughly 1100px. Under the
 * breakpoint the palette and side panel become overlay drawers instead, so
 * the canvas keeps the full width and either panel is one tap away.
 *
 * Above the breakpoint the same two flags say whether the columns are there
 * at all: the toolbar's toggles take them away and bring them back, and the
 * choice is remembered. They start open — the layout the app has always had.
 * On a narrow window they start closed, because a drawer that opens itself
 * over the diagram is not what anybody asked for.
 *
 * Opening one drawer closes the other: on a screen this narrow, two overlays
 * at once would cover the diagram entirely. Above the breakpoint the two
 * columns are independent — taking one away says nothing about the other.
 *
 * `sideWidth` is the one part of that the user owns. It stays `null` until
 * somebody drags the divider, and while it is null the stylesheet decides —
 * which is what keeps the responsive steps (380 → 320 → drawer) working for
 * everyone who never touches it.
 */
const STORAGE_KEY = "graph:layout";
const PANELS_KEY = "graph:panels";
const CODE_KEY = "graph:code-dock";
const INSPECTOR_KEY = "graph:inspector";

/**
 * The stylesheet's drawer breakpoint (`@media (max-width: 900px)`), asked in
 * JavaScript so the flags and the CSS cannot drift apart about which layout
 * they are describing.
 */
const DRAWER_QUERY = "(max-width: 900px)";

/** Whether the panels are drawers right now rather than columns. */
function drawers(): boolean {
  try {
    return window.matchMedia(DRAWER_QUERY).matches;
  } catch {
    // No matchMedia (older embedders): the roomy default — columns.
    return false;
  }
}

/**
 * Both floors are also written into `.side` in the stylesheet, which is what
 * enforces them at paint time — keep the two in step.
 *
 * Narrower than the first and the code editor is a column of broken lines;
 * past the second, the canvas the app exists for is a sliver.
 */
export const MIN_SIDE_WIDTH = 260;
const MIN_CANVAS_WIDTH = 520;

/**
 * What the panel may be right now, given the window it has to fit in.
 *
 * Used while dragging, so the divider stops where the panel stops instead of
 * banking hundreds of unusable pixels you then have to drag back. A window
 * that later gets narrower is *not* clamped through here: that would rewrite
 * the stored preference, and closing a laptop lid should not cost you the
 * width you chose on the big screen. The stylesheet fits it to the window.
 */
export function clampSideWidth(px: number, viewport = window.innerWidth): number {
  const max = Math.max(viewport - MIN_CANVAS_WIDTH, MIN_SIDE_WIDTH);
  return Math.round(Math.min(Math.max(px, MIN_SIDE_WIDTH), max));
}

/** The code dock's own floor, about three lines and its header bar. */
export const MIN_CODE_HEIGHT = 120;
/** What the canvas (and its chrome) keeps however tall the code dock gets. */
const MIN_CANVAS_HEIGHT = 220;

export function clampCodeHeight(px: number, viewport = window.innerHeight): number {
  const max = Math.max(MIN_CODE_HEIGHT, viewport - MIN_CANVAS_HEIGHT);
  return Math.round(Math.min(Math.max(px, MIN_CODE_HEIGHT), max));
}

interface LayoutState {
  /** The palette column above the breakpoint; its drawer below it. */
  paletteOpen: boolean;
  /** The side panel's column above the breakpoint; its drawer below it. */
  sideOpen: boolean;
  /** User-chosen width in px, or null to follow the stylesheet. */
  sideWidth: number | null;
  /** Whether the Mermaid code dock under the canvas is expanded. */
  codeOpen: boolean;
  /** User-chosen height of the code dock in px, or null for the stylesheet. */
  codeHeight: number | null;
  /**
   * Whether the element properties panel on the right of the code dock is
   * open. Starts open; when closed a narrow rail stays in its place to bring
   * it back.
   */
  inspectorOpen: boolean;
  togglePalette: () => void;
  toggleSide: () => void;
  toggleCode: () => void;
  setCodeOpen: (open: boolean) => void;
  closeDrawers: () => void;
  setSideWidth: (px: number) => void;
  resetSideWidth: () => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setCodeHeight: (px: number) => void;
  resetCodeHeight: () => void;
}

type Panels = Pick<LayoutState, "paletteOpen" | "sideOpen">;
type CodeDock = Pick<LayoutState, "codeOpen" | "codeHeight">;

function load(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = (JSON.parse(raw) as { sideWidth?: unknown }).sideWidth;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function persist(sideWidth: number | null) {
  try {
    if (sideWidth === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify({ sideWidth }));
  } catch {
    // Storage unavailable; the width still holds for this session.
  }
}

function loadPanels(): Panels | null {
  try {
    const raw = localStorage.getItem(PANELS_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { paletteOpen?: unknown; sideOpen?: unknown };
    if (typeof value.paletteOpen !== "boolean" || typeof value.sideOpen !== "boolean") {
      return null;
    }
    return { paletteOpen: value.paletteOpen, sideOpen: value.sideOpen };
  } catch {
    return null;
  }
}

/**
 * Remember the columns, and forget them once both are back.
 *
 * Written only at wide widths: below the breakpoint the same flags are
 * drawer state, which has always started closed each session, and a tablet's
 * open drawer is not a choice about the desktop layout.
 */
function persistPanels(panels: Panels) {
  try {
    if (panels.paletteOpen && panels.sideOpen) localStorage.removeItem(PANELS_KEY);
    else localStorage.setItem(PANELS_KEY, JSON.stringify(panels));
  } catch {
    // Storage unavailable; the panels still hold for this session.
  }
}

/** What the two flags mean when nothing has been chosen yet. */
function initialPanels(): Panels {
  // Drawers start closed whatever the wide layout remembered: one left open
  // would cover the diagram on first paint.
  if (drawers()) return { paletteOpen: false, sideOpen: false };
  return loadPanels() ?? { paletteOpen: true, sideOpen: true };
}

function loadCodeDock(): CodeDock {
  try {
    const raw = localStorage.getItem(CODE_KEY);
    if (!raw) return { codeOpen: true, codeHeight: null };
    const value = JSON.parse(raw) as { open?: unknown; height?: unknown };
    return {
      codeOpen: value.open !== false,
      codeHeight:
        typeof value.height === "number" && Number.isFinite(value.height) ? value.height : null,
    };
  } catch {
    return { codeOpen: true, codeHeight: null };
  }
}

function persistCodeDock(dock: CodeDock) {
  try {
    if (dock.codeOpen && dock.codeHeight === null) localStorage.removeItem(CODE_KEY);
    else
      localStorage.setItem(
        CODE_KEY,
        JSON.stringify({ open: dock.codeOpen, height: dock.codeHeight }),
      );
  } catch {
    // Storage unavailable; the dock still holds for this session.
  }
}

function loadInspectorOpen(): boolean {
  try {
    const raw = localStorage.getItem(INSPECTOR_KEY);
    if (!raw) return true;
    return (JSON.parse(raw) as { open?: unknown }).open !== false;
  } catch {
    return true;
  }
}

function persistInspector(open: boolean) {
  try {
    if (open) localStorage.removeItem(INSPECTOR_KEY);
    else localStorage.setItem(INSPECTOR_KEY, JSON.stringify({ open }));
  } catch {
    // Storage unavailable; the choice still holds for this session.
  }
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...initialPanels(),
  sideWidth: load(),
  ...loadCodeDock(),
  inspectorOpen: loadInspectorOpen(),
  togglePalette: () => {
    const narrow = drawers();
    const paletteOpen = !get().paletteOpen;
    const sideOpen = narrow ? false : get().sideOpen;
    set({ paletteOpen, sideOpen });
    if (!narrow) persistPanels({ paletteOpen, sideOpen });
  },
  toggleSide: () => {
    const narrow = drawers();
    const sideOpen = !get().sideOpen;
    const paletteOpen = narrow ? false : get().paletteOpen;
    set({ paletteOpen, sideOpen });
    if (!narrow) persistPanels({ paletteOpen, sideOpen });
  },
  toggleCode: () => {
    const codeOpen = !get().codeOpen;
    set({ codeOpen });
    persistCodeDock({ codeOpen, codeHeight: get().codeHeight });
  },
  setCodeOpen: (codeOpen) => {
    set({ codeOpen });
    persistCodeDock({ codeOpen, codeHeight: get().codeHeight });
  },
  closeDrawers: () => set({ paletteOpen: false, sideOpen: false }),
  setSideWidth: (px) => {
    const width = clampSideWidth(px);
    set({ sideWidth: width });
    persist(width);
  },
  resetSideWidth: () => {
    set({ sideWidth: null });
    persist(null);
  },
  setInspectorOpen: (inspectorOpen) => {
    if (get().inspectorOpen === inspectorOpen) return;
    set({ inspectorOpen });
    persistInspector(inspectorOpen);
  },
  toggleInspector: () => {
    const inspectorOpen = !get().inspectorOpen;
    set({ inspectorOpen });
    persistInspector(inspectorOpen);
  },
  setCodeHeight: (px) => {
    const codeHeight = clampCodeHeight(px);
    set({ codeHeight });
    persistCodeDock({ codeOpen: get().codeOpen, codeHeight });
  },
  resetCodeHeight: () => {
    set({ codeHeight: null });
    persistCodeDock({ codeOpen: get().codeOpen, codeHeight: null });
  },
}));

/**
 * Crossing the breakpoint changes what the flags mean, so they are set again
 * when it does: drawers on the way down (closed, as they always start), and
 * the remembered columns on the way up — otherwise a window widened from
 * narrow would come back with no panels at all, having never been told to
 * show them.
 */
try {
  const mq = window.matchMedia(DRAWER_QUERY);
  const onBreakpoint = () => {
    if (mq.matches) {
      useLayoutStore.setState({ paletteOpen: false, sideOpen: false });
      return;
    }
    useLayoutStore.setState(loadPanels() ?? { paletteOpen: true, sideOpen: true });
  };
  mq.addEventListener("change", onBreakpoint);
} catch {
  // No matchMedia: the flags keep what they have across a resize.
}
