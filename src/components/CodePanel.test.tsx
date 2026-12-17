import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
  useLayoutStore.setState({ codeOpen: true, codeHeight: null });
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
});
