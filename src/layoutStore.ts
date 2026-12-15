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

/** Which of the side panel's tabs is showing. */
export type SourceTab = "code" | "generate" | "prompt";

interface LayoutState {
  /** The palette column above the breakpoint; its drawer below it. */
  paletteOpen: boolean;
  /** The side panel's column above the breakpoint; its drawer below it. */
  sideOpen: boolean;
  /** User-chosen width in px, or null to follow the stylesheet. */
  sideWidth: number | null;
  /**
   * The side panel's active tab.
   *
   * Held here rather than inside the panel because the inspector is its
   * sibling: the diagram's own properties are shown under the Mermaid tab
   * and nowhere else, so the two need to agree on which tab is showing.
   */
  sourceTab: SourceTab;
  togglePalette: () => void;
  toggleSide: () => void;
  closeDrawers: () => void;
  setSideWidth: (px: number) => void;
  resetSideWidth: () => void;
  setSourceTab: (tab: SourceTab) => void;
}

type Panels = Pick<LayoutState, "paletteOpen" | "sideOpen">;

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

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...initialPanels(),
  sideWidth: load(),
  sourceTab: "code",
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
  setSourceTab: (sourceTab) => set({ sourceTab }),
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
