import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampCodeHeight,
  clampSideWidth,
  MIN_CODE_HEIGHT,
  MIN_SIDE_WIDTH,
  useLayoutStore,
} from "./layoutStore";

beforeEach(() => {
  localStorage.clear();
  useLayoutStore.setState({
    sideWidth: null,
    paletteOpen: false,
    sideOpen: false,
    codeOpen: true,
    codeHeight: null,
    inspectorOpen: true,
  });
});

describe("side panel width", () => {
  it("follows the stylesheet until somebody drags the divider", () => {
    expect(useLayoutStore.getState().sideWidth).toBeNull();
  });

  it("remembers a dragged width", () => {
    // Comfortably inside the range the test environment's window allows.
    useLayoutStore.getState().setSideWidth(420);
    expect(useLayoutStore.getState().sideWidth).toBe(420);
    expect(JSON.parse(localStorage.getItem("graph:layout") ?? "{}")).toEqual({
      sideWidth: 420,
    });
  });

  it("hands the width back to the stylesheet on reset", () => {
    useLayoutStore.getState().setSideWidth(420);
    useLayoutStore.getState().resetSideWidth();
    expect(useLayoutStore.getState().sideWidth).toBeNull();
    // Left behind, a stored width would come back on the next reload.
    expect(localStorage.getItem("graph:layout")).toBeNull();
  });

  it("keeps the panel readable and the canvas alive while dragging", () => {
    expect(clampSideWidth(10, 1440)).toBe(MIN_SIDE_WIDTH);
    expect(clampSideWidth(1400, 1440)).toBe(920);
    expect(clampSideWidth(400, 1440)).toBe(400);
  });

  it("never squeezes the panel below its minimum, however narrow the window", () => {
    // A window smaller than panel + canvas cannot satisfy both; the panel
    // keeps its floor rather than collapsing to a sliver.
    expect(clampSideWidth(500, 400)).toBe(MIN_SIDE_WIDTH);
  });
});

/**
 * The two panels' visibility, above the drawer breakpoint.
 *
 * jsdom's window is wide, so the flags describe columns by default; the
 * narrow case is asked for by putting a matchMedia in the way.
 */
describe("panel visibility", () => {
  /** Report the drawer breakpoint, and nothing else, until taken away. */
  function stubDrawers(): () => void {
    const original = window.matchMedia;
    const fake = ((query: string) => ({
      matches: query.includes("max-width: 900px"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    window.matchMedia = fake;
    return () => {
      window.matchMedia = original;
    };
  }

  it("shows both panels at a wide window until one is taken away", () => {
    useLayoutStore.setState({ paletteOpen: true, sideOpen: true });
    useLayoutStore.getState().togglePalette();
    expect(useLayoutStore.getState().paletteOpen).toBe(false);
    // One column says nothing about the other.
    expect(useLayoutStore.getState().sideOpen).toBe(true);
    expect(JSON.parse(localStorage.getItem("graph:panels") ?? "{}")).toEqual({
      paletteOpen: false,
      sideOpen: true,
    });
  });

  it("remembers which panels are showing", async () => {
    useLayoutStore.setState({ paletteOpen: true, sideOpen: true });
    useLayoutStore.getState().toggleSide();
    vi.resetModules();
    const fresh = await import("./layoutStore");
    expect(fresh.useLayoutStore.getState().paletteOpen).toBe(true);
    expect(fresh.useLayoutStore.getState().sideOpen).toBe(false);
  });

  it("shows both panels when nothing was ever chosen", async () => {
    vi.resetModules();
    const fresh = await import("./layoutStore");
    expect(fresh.useLayoutStore.getState().paletteOpen).toBe(true);
    expect(fresh.useLayoutStore.getState().sideOpen).toBe(true);
  });

  it("below the breakpoint they are drawers, and leave the stored columns alone", () => {
    useLayoutStore.setState({ paletteOpen: true, sideOpen: true });
    useLayoutStore.getState().toggleSide();
    const stored = localStorage.getItem("graph:panels");

    const restore = stubDrawers();
    try {
      useLayoutStore.setState({ paletteOpen: false, sideOpen: true });
      useLayoutStore.getState().togglePalette();
      expect(useLayoutStore.getState().paletteOpen).toBe(true);
      // Opening one drawer closes the other: two overlays would cover the
      // diagram entirely.
      expect(useLayoutStore.getState().sideOpen).toBe(false);
      useLayoutStore.getState().toggleSide();
      expect(useLayoutStore.getState().sideOpen).toBe(true);
      expect(useLayoutStore.getState().paletteOpen).toBe(false);
      // Drawer state has never been a stored preference, and does not
      // overwrite the one the wide layout keeps.
      expect(localStorage.getItem("graph:panels")).toBe(stored);
    } finally {
      restore();
    }
  });
});

/**
 * The code dock under the canvas: open by default, collapsible, and its
 * dragged height remembered with the same "null means the stylesheet" rule as
 * the side panel's width.
 */
describe("code dock", () => {
  it("starts open and at the stylesheet's height", () => {
    expect(useLayoutStore.getState().codeOpen).toBe(true);
    expect(useLayoutStore.getState().codeHeight).toBeNull();
  });

  it("remembers a collapsed dock and clears the key when reopened", () => {
    useLayoutStore.getState().toggleCode();
    expect(useLayoutStore.getState().codeOpen).toBe(false);
    expect(JSON.parse(localStorage.getItem("graph:code-dock") ?? "{}")).toEqual({
      open: false,
      height: null,
    });
    useLayoutStore.getState().toggleCode();
    expect(useLayoutStore.getState().codeOpen).toBe(true);
    expect(localStorage.getItem("graph:code-dock")).toBeNull();
  });

  it("remembers a dragged height and resets it", () => {
    useLayoutStore.getState().setCodeHeight(260);
    expect(useLayoutStore.getState().codeHeight).toBe(260);
    expect(JSON.parse(localStorage.getItem("graph:code-dock") ?? "{}")).toEqual({
      open: true,
      height: 260,
    });
    useLayoutStore.getState().resetCodeHeight();
    expect(useLayoutStore.getState().codeHeight).toBeNull();
    expect(localStorage.getItem("graph:code-dock")).toBeNull();
  });

  it("clamps the dock between its floor and the canvas's minimum", () => {
    expect(clampCodeHeight(10, 1440)).toBe(MIN_CODE_HEIGHT);
    expect(clampCodeHeight(2000, 1440)).toBe(1220);
    expect(clampCodeHeight(300, 1440)).toBe(300);
  });
});

describe("the element properties panel", () => {
  it("starts open and remembers being hidden", async () => {
    expect(useLayoutStore.getState().inspectorOpen).toBe(true);
    useLayoutStore.getState().toggleInspector();
    expect(useLayoutStore.getState().inspectorOpen).toBe(false);
    expect(JSON.parse(localStorage.getItem("graph:inspector") ?? "{}")).toEqual({
      open: false,
    });

    vi.resetModules();
    const fresh = await import("./layoutStore");
    expect(fresh.useLayoutStore.getState().inspectorOpen).toBe(false);

    fresh.useLayoutStore.getState().setInspectorOpen(true);
    expect(localStorage.getItem("graph:inspector")).toBeNull();
  });
});
