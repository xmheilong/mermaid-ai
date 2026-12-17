import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "../i18n/en";
import { useLayoutStore } from "../layoutStore";
import { useGraphStore } from "../store";
import { CodePanel } from "./CodePanel";
import { useCodeSearch } from "./codeSearch";

// CodeMirror wants a real layout to mount into.
vi.mock("./CodeEditor", () => ({ CodeEditor: () => <div data-testid="editor" /> }));
// Mermaid is ~2 MB and draws by measuring text, which jsdom cannot do.
vi.mock("./MermaidPreview", () => ({
  MermaidPreview: () => <div data-testid="preview" />,
}));

afterEach(cleanup);

beforeEach(() => {
  useLayoutStore.setState({ codeOpen: true, codeHeight: null, inspectorOpen: true });
  useCodeSearch.setState({
    query: "",
    replacement: "",
    replaceOpen: false,
    wholeWord: false,
    current: 0,
  });
});

/**
 * The Mermaid source is a dock under the canvas now: it can be collapsed to
 * its header bar and grown back, and it no longer shares the side panel with
 * the chat.
 */
describe("the code dock", () => {
  it("shows the editor without a tab strip", () => {
    render(<CodePanel />);
    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("collapses the editor and opens it again", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    expect(screen.getByTestId("editor")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: en["panel.collapseCode"] }));
    expect(screen.queryByTestId("editor")).toBeNull();

    await user.click(screen.getByRole("button", { name: en["panel.expandCode"] }));
    expect(screen.getByTestId("editor")).toBeTruthy();
  });

  it("remembers the collapsed state in the layout store", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    await user.click(screen.getByRole("button", { name: en["panel.collapseCode"] }));
    expect(useLayoutStore.getState().codeOpen).toBe(false);
    expect(JSON.parse(localStorage.getItem("graph:code-dock") ?? "{}")).toEqual({
      open: false,
      height: null,
    });
  });
});

/**
 * The Preview tab is gone, but Mermaid's own rendering of a wide diagram is
 * still the way out of the dock: the expand button opens it over the panel.
 */
describe("the expanded preview", () => {
  it("opens over the code dock and closes again", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: en["panel.expand"] }));
    const dialog = await screen.findByRole("dialog", { name: en["panel.previewTitle"] });
    expect(dialog.querySelector('[data-testid="preview"]')).not.toBeNull();

    await user.click(screen.getByRole("button", { name: en["common.close"] }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the editor bar", () => {
  it("has a whole-word search toggle", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    const toggle = screen.getByRole("button", { name: en["editor.wholeWord"] });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    expect(useCodeSearch.getState().wholeWord).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a quiet status for an unfinished preview, not the error strip", () => {
    useGraphStore.setState({ previewError: "Parse error: unfinished", parseError: null });
    try {
      render(<CodePanel />);
      expect(screen.getByText(en["editor.previewIncomplete"])).toBeTruthy();
      expect(document.querySelector(".parse-error")).toBeNull();
      expect(document.querySelector(".editor-status-soft")).not.toBeNull();
    } finally {
      useGraphStore.setState({ previewError: null });
    }
  });

  it("shows a parsing status while a preview is in flight", () => {
    useGraphStore.setState({ previewError: null, previewing: true });
    try {
      render(<CodePanel />);
      expect(screen.getByText(en["editor.parsing"])).toBeTruthy();
    } finally {
      useGraphStore.setState({ previewing: false });
    }
  });

  it("has a Check button that asks the store to check the code", async () => {
    const original = useGraphStore.getState().checkCode;
    const checkCode = vi.fn(async () => {});
    useGraphStore.setState({ checkCode });
    try {
      const user = userEvent.setup();
      render(<CodePanel />);
      await user.click(screen.getByRole("button", { name: en["editor.check"] }));
      expect(checkCode).toHaveBeenCalledTimes(1);
    } finally {
      useGraphStore.setState({ checkCode: original });
    }
  });

  it("always shows the element properties panel beside the editor", () => {
    const original = useGraphStore.getState();
    useGraphStore.setState({
      kind: "flowchart",
      nodes: [
        {
          id: "a",
          type: "shape",
          position: { x: 0, y: 0 },
          data: { label: "Start", shape: "square", direction: "TB" },
          selected: true,
        } as never,
      ],
      edges: [],
      code: 'flowchart TD\n  a["Start"]\n',
    });
    try {
      render(<CodePanel />);
      expect(document.querySelector(".inspector")).not.toBeNull();
      expect(document.querySelector(".inspector-toggle")).not.toBeNull();
      expect(document.querySelector(".inspector-restore")).toBeNull();
    } finally {
      useGraphStore.setState(original);
    }
  });

  it("folds the properties panel into a rail that opens it again", async () => {
    useGraphStore.setState({
      kind: "flowchart",
      nodes: [
        {
          id: "a",
          type: "shape",
          position: { x: 0, y: 0 },
          data: { label: "Start", shape: "square", direction: "TB" },
          selected: true,
        } as never,
      ],
      edges: [],
      code: 'flowchart TD\n  a["Start"]\n',
    });
    const user = userEvent.setup();
    render(<CodePanel />);
    await user.click(document.querySelector(".inspector-toggle") as HTMLElement);
    expect(useLayoutStore.getState().inspectorOpen).toBe(false);
    expect(document.querySelector(".inspector")).toBeNull();
    const restore = screen.getByRole("button", { name: en["panel.openInspector"] });
    expect(restore.getAttribute("aria-pressed")).toBe("false");
    await user.click(restore);
    expect(useLayoutStore.getState().inspectorOpen).toBe(true);
    expect(document.querySelector(".inspector")).not.toBeNull();
    expect(document.querySelector(".inspector-restore")).toBeNull();
  });

  it("lets selection control the panel only while the switch is on", async () => {
    const shape = {
      id: "a",
      type: "shape",
      position: { x: 0, y: 0 },
      data: { label: "Start", shape: "square", direction: "TB" },
      selected: false,
    } as never;
    useGraphStore.setState({
      kind: "flowchart",
      nodes: [shape],
      edges: [],
      code: 'flowchart TD\n  a["Start"]\n',
    });
    const user = userEvent.setup();
    render(<CodePanel />);

    // Switch on, nothing selected: the rail stays visible in its "on" state.
    const rail = () => document.querySelector(".inspector-restore") as HTMLButtonElement | null;
    expect(document.querySelector(".inspector")).toBeNull();
    expect(rail()?.classList.contains("on")).toBe(true);
    expect(rail()?.getAttribute("aria-pressed")).toBe("true");

    // Clicking an element opens the panel; clicking blank (no selection) hides it.
    useGraphStore.setState({
      nodes: [{ ...(shape as object), selected: true }] as never,
    });
    await screen.findByText(en["insp.label"]);
    await user.click(document.querySelector(".inspector-toggle") as HTMLElement);
    // Hiding also turns the switch off: selecting an element no longer opens it.
    expect(useLayoutStore.getState().inspectorOpen).toBe(false);
    expect(document.querySelector(".inspector")).toBeNull();
    useGraphStore.setState({
      nodes: [{ ...(shape as object), selected: false }] as never,
    });
    useGraphStore.setState({
      nodes: [{ ...(shape as object), selected: true }] as never,
    });
    await waitFor(() => expect(document.querySelector(".inspector")).toBeNull());
    expect(rail()?.classList.contains("on")).toBe(false);
    expect(rail()?.getAttribute("aria-pressed")).toBe("false");

    // Turning it back on opens the already-selected element immediately.
    await user.click(screen.getByRole("button", { name: en["panel.openInspector"] }));
    expect(useLayoutStore.getState().inspectorOpen).toBe(true);
    expect(document.querySelector(".inspector")).not.toBeNull();

    // Clearing the selection hides the panel but leaves the switch on.
    useGraphStore.setState({
      nodes: [{ ...(shape as object), selected: false }] as never,
    });
    await waitFor(() => expect(document.querySelector(".inspector")).toBeNull());
    expect(rail()?.classList.contains("on")).toBe(true);
    expect(rail()?.getAttribute("aria-pressed")).toBe("true");
  });
});
