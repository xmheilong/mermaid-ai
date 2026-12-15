import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SYSTEM_PROMPT, effectiveSystemPrompt, useAiPrompt } from "./prompt";

beforeEach(() => {
  localStorage.clear();
  useAiPrompt.setState({ prompt: DEFAULT_SYSTEM_PROMPT });
});

describe("the system prompt", () => {
  it("starts on the built-in prompt the chat already sends", () => {
    expect(useAiPrompt.getState().prompt).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(useAiPrompt.getState().effectivePrompt()).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  it("keeps a custom prompt and sends it with the next turn", () => {
    useAiPrompt.getState().setPrompt("Answer in one sentence.");
    expect(useAiPrompt.getState().prompt).toBe("Answer in one sentence.");
    expect(useAiPrompt.getState().effectivePrompt()).toBe("Answer in one sentence.");
    expect(localStorage.getItem("graph:ai-prompt")).toBe("Answer in one sentence.");
  });

  it("falls back to the default when the prompt is blank", () => {
    useAiPrompt.getState().setPrompt("   ");
    expect(useAiPrompt.getState().effectivePrompt()).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(effectiveSystemPrompt("")).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  it("puts the built-in prompt back and drops the stored override", () => {
    useAiPrompt.getState().setPrompt("custom");
    useAiPrompt.getState().resetPrompt();
    expect(useAiPrompt.getState().prompt).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(localStorage.getItem("graph:ai-prompt")).toBeNull();
  });
});
