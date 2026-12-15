import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROMPT_MODE,
  DEFAULT_SYSTEM_PROMPT,
  PROMPT_MODES,
  PROMPT_PRESETS,
  useAiPrompt,
} from "./prompt";

function reset() {
  localStorage.clear();
  useAiPrompt.setState({
    prompts: { ...PROMPT_PRESETS },
    mode: DEFAULT_PROMPT_MODE,
    draft: PROMPT_PRESETS[DEFAULT_PROMPT_MODE],
  });
}

beforeEach(reset);

describe("the system prompts, one per mode", () => {
  it("starts on the custom mode with every mode on its preset", () => {
    expect(useAiPrompt.getState().mode).toBe("custom");
    for (const mode of PROMPT_MODES) {
      expect(useAiPrompt.getState().prompts[mode]).toBe(PROMPT_PRESETS[mode]);
    }
    expect(useAiPrompt.getState().effectivePrompt()).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  it("keeps a mode's edited prompt and sends it with the next turn in that mode", () => {
    useAiPrompt.getState().setPrompt("execute", "Answer as a terse checklist.");
    expect(useAiPrompt.getState().prompts.execute).toBe("Answer as a terse checklist.");
    expect(useAiPrompt.getState().effectivePrompt("execute")).toBe(
      "Answer as a terse checklist.",
    );
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}")).toMatchObject({
      execute: "Answer as a terse checklist.",
    });
  });

  it("falls back to a mode's preset when its prompt is blank", () => {
    useAiPrompt.getState().setPrompt("teach", "   ");
    expect(useAiPrompt.getState().effectivePrompt("teach")).toBe(PROMPT_PRESETS.teach);
  });

  it("puts a mode's preset back and drops its stored override", () => {
    useAiPrompt.getState().setPrompt("review", "custom");
    useAiPrompt.getState().resetPrompt("review");
    expect(useAiPrompt.getState().prompts.review).toBe(PROMPT_PRESETS.review);
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").review).toBeUndefined();
  });

  it("switching mode changes what the next turn asks with, and remembers the choice", () => {
    useAiPrompt.getState().setMode("co-create");
    expect(useAiPrompt.getState().mode).toBe("co-create");
    expect(useAiPrompt.getState().effectivePrompt()).toBe(PROMPT_PRESETS["co-create"]);
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").mode).toBe("co-create");
    useAiPrompt.getState().setMode("execute");
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").mode).toBe("execute");
  });

  it("does not let one mode's edit erase another's", () => {
    useAiPrompt.getState().setPrompt("execute", "exec text");
    useAiPrompt.getState().setPrompt("review", "review text");
    useAiPrompt.getState().setMode("teach");
    const stored = JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}");
    expect(stored).toMatchObject({
      execute: "exec text",
      review: "review text",
      mode: "teach",
    });
  });

  it("migrates a pre-modes stored prompt into the custom mode", async () => {
    localStorage.clear();
    localStorage.setItem("graph:ai-prompt", "Old custom prompt.");
    vi.resetModules();
    const fresh = await import("./prompt");
    expect(fresh.useAiPrompt.getState().prompts.custom).toBe("Old custom prompt.");
    expect(fresh.useAiPrompt.getState().effectivePrompt()).toBe("Old custom prompt.");
  });
});
