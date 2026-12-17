import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "../i18n/en";
import {
  DEFAULT_PROMPT_MODE,
  DEFAULT_SYSTEM_PROMPT,
  PROMPT_PRESETS,
  useAiPrompt,
} from "../ai/prompt";
import { usePrefs } from "../prefs";
import { SettingsDialog } from "./SettingsDialog";

afterEach(cleanup);

beforeEach(() => {
  useAiPrompt.setState({
    prompts: { ...PROMPT_PRESETS },
    mode: DEFAULT_PROMPT_MODE,
    draft: PROMPT_PRESETS[DEFAULT_PROMPT_MODE],
  });
  usePrefs.setState({ showInspector: false });
  localStorage.removeItem("graph:prefs");
  localStorage.removeItem("graph:ai-prompts");
  localStorage.removeItem("graph:ai-prompt");
});

/**
 * The system prompt used to be a tab in the side panel. It is a global
 * setting, so it lives in the settings dialog now, reached from the toolbar's
 * overflow menu.
 */
describe("the settings dialog's system prompt", () => {
  it("edits the prompt the chat asks with and restores the default", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: en["settings.title"] })).toBeTruthy();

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
    expect(useAiPrompt.getState().prompts.optimize).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(save.disabled).toBe(false);
    expect(reset.disabled).toBe(false);

    await user.click(save);
    expect(useAiPrompt.getState().prompts.optimize).toBe("Answer in one word.");
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").optimize).toBe(
      "Answer in one word.",
    );
    expect(save.disabled).toBe(true);

    await user.click(reset);
    expect(field.value).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(useAiPrompt.getState().prompts.optimize).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(
      JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").optimize,
    ).toBeUndefined();
  });

  it("saves an emptied prompt as empty instead of bringing the preset back", async () => {
    const user = userEvent.setup();
    render(<SettingsDialog onClose={vi.fn()} />);
    const field = screen.getByLabelText(en["prompt.label"]) as HTMLTextAreaElement;
    const save = screen.getByRole("button", { name: en["prompt.save"] }) as HTMLButtonElement;
    const reset = screen.getByRole("button", { name: en["prompt.default"] }) as HTMLButtonElement;
    await user.clear(field);
    await user.click(save);
    expect(useAiPrompt.getState().prompts.optimize).toBe("");
    expect(useAiPrompt.getState().effectivePrompt()).toBe("");
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").optimize).toBe("");
    expect(reset.disabled).toBe(false);
    await user.click(reset);
    expect(field.value).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(
      JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").optimize,
    ).toBeUndefined();
  });

  it("closes from its Close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: en["common.close"] }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers the element properties panel, off by default, and remembers turning it on", async () => {
    const user = userEvent.setup();
    render(<SettingsDialog onClose={vi.fn()} />);
    const toggle = screen.getByRole("checkbox", {
      name: new RegExp(en["settings.showInspector"]),
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    await user.click(toggle);
    expect(toggle.checked).toBe(true);
    expect(usePrefs.getState().showInspector).toBe(true);
    expect(
      (JSON.parse(localStorage.getItem("graph:prefs") ?? "{}") as { showInspector?: boolean })
        .showInspector,
    ).toBe(true);
  });
});
