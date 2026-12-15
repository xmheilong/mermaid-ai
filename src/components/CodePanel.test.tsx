import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "../i18n/en";
import { DEFAULT_SYSTEM_PROMPT, useAiPrompt } from "../ai/prompt";
import { useLayoutStore } from "../layoutStore";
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

beforeEach(() => {
  useAiPrompt.setState({ prompt: DEFAULT_SYSTEM_PROMPT });
  useLayoutStore.setState({ sourceTab: "code" });
});

/**
 * The panel is three tabs now: the Mermaid source, the chat, and the prompt
 * the chat asks with. The preview and outline tabs were removed — the canvas
 * is the picture, and the outline was a second rendering of what the source
 * already says.
 */
describe("the source panel's tabs", () => {
  it("offers the Mermaid source, the chat, and the prompt", () => {
    render(<CodePanel />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      en["panel.tabCode"],
      en["ai.tab"],
      en["prompt.tab"],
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

  it("edits the prompt the chat asks with and restores the default", async () => {
    const user = userEvent.setup();
    render(<CodePanel />);
    await user.click(screen.getByRole("tab", { name: en["prompt.tab"] }));

    const field = screen.getByLabelText(en["prompt.label"]) as HTMLTextAreaElement;
    expect(field.value).toBe(DEFAULT_SYSTEM_PROMPT);
    const reset = screen.getByRole("button", {
      name: en["prompt.default"],
    }) as HTMLButtonElement;
    const save = screen.getByRole("button", { name: en["prompt.save"] }) as HTMLButtonElement;
    expect(reset.disabled).toBe(true);
    expect(save.disabled).toBe(true);

    await user.clear(field);
    await user.type(field, "Answer in one word.");
    // Typed text stays a draft until Save: the next turn still sees the old
    // prompt, and Save is the control that commits it.
    expect(useAiPrompt.getState().prompt).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(save.disabled).toBe(false);
    expect(reset.disabled).toBe(false);

    await user.click(save);
    expect(useAiPrompt.getState().prompt).toBe("Answer in one word.");
    expect(localStorage.getItem("graph:ai-prompt")).toBe("Answer in one word.");
    expect(save.disabled).toBe(true);

    await user.click(reset);
    expect(field.value).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(useAiPrompt.getState().prompt).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(localStorage.getItem("graph:ai-prompt")).toBeNull();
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
