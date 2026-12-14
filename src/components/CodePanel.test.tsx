import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "../i18n/en";
import { CodePanel } from "./CodePanel";

// CodeMirror wants a real layout to mount into.
vi.mock("./CodeEditor", () => ({ CodeEditor: () => <div data-testid="editor" /> }));
// The chat brings its engines and their forms; the panel's tab switching is
// what is under test.
vi.mock("./AiPanel", () => ({ AiPanel: () => <div data-testid="chat" /> }));
// Mermaid is ~2 MB and draws by measuring text, which jsdom cannot do.
vi.mock("./MermaidPreview", () => ({
  MermaidPreview: () => <div data-testid="preview" />,
}));

afterEach(cleanup);

/**
 * The panel is two tabs now: the Mermaid source and the chat. The preview and
 * outline tabs were removed — the canvas is the picture, and the outline was
 * a second rendering of what the source already says.
 */
describe("the source panel's tabs", () => {
  it("offers the Mermaid source and the chat, and nothing else", () => {
    render(<CodePanel />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      en["panel.tabCode"],
      en["ai.tab"],
    ]);
  });

  it("swaps the editor for the chat", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    expect(screen.getByTestId("editor")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: en["ai.tab"] }));
    expect(await screen.findByTestId("chat")).toBeTruthy();
    expect(screen.queryByTestId("editor")).toBeNull();
  });

  it("comes back to the source", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    await user.click(screen.getByRole("tab", { name: en["ai.tab"] }));
    await screen.findByTestId("chat");

    await user.click(screen.getByRole("tab", { name: en["panel.tabCode"] }));
    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(screen.queryByTestId("chat")).toBeNull();
  });
});

/**
 * The Preview tab is gone, but Mermaid's own rendering of a wide diagram is
 * still the way out of the column: the expand button opens it over the panel.
 */
describe("the expanded preview", () => {
  it("opens over the Mermaid tab and closes again", async () => {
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
