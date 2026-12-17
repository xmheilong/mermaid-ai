import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROMPT_MODE,
  DEFAULT_REQUEST_KEYS,
  DEFAULT_SYSTEM_PROMPT,
  MODE_PLACEHOLDER_KEYS,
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

describe("the system prompts, one per work mode", () => {
  it("starts on optimize with every mode on its preset", () => {
    expect(useAiPrompt.getState().mode).toBe("optimize");
    for (const mode of PROMPT_MODES) {
      expect(useAiPrompt.getState().prompts[mode]).toBe(PROMPT_PRESETS[mode]);
    }
    expect(useAiPrompt.getState().effectivePrompt()).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  it("keeps a mode's edited prompt and sends it with the next turn in that mode", () => {
    useAiPrompt.getState().setPrompt("create", "Answer as a terse checklist.");
    expect(useAiPrompt.getState().prompts.create).toBe("Answer as a terse checklist.");
    expect(useAiPrompt.getState().effectivePrompt("create")).toBe(
      "Answer as a terse checklist.",
    );
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}")).toMatchObject({
      create: "Answer as a terse checklist.",
    });
  });

  it("starts Q&A with no prompt and sends nothing when a prompt is cleared", () => {
    expect(PROMPT_PRESETS.qa).toBe("");
    expect(useAiPrompt.getState().effectivePrompt("qa")).toBe("");
    useAiPrompt.getState().setPrompt("qa", "   ");
    expect(useAiPrompt.getState().effectivePrompt("qa")).toBe("");
  });

  it("keeps a cleared New or Current prompt empty across a reload", async () => {
    useAiPrompt.getState().setPrompt("create", "");
    useAiPrompt.getState().setPrompt("optimize", "");
    expect(useAiPrompt.getState().effectivePrompt("create")).toBe("");
    expect(useAiPrompt.getState().effectivePrompt("optimize")).toBe("");
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}")).toMatchObject({
      create: "",
      optimize: "",
    });
    vi.resetModules();
    const fresh = await import("./prompt");
    expect(fresh.useAiPrompt.getState().effectivePrompt("create")).toBe("");
    expect(fresh.useAiPrompt.getState().effectivePrompt("optimize")).toBe("");
  });

  it("puts a mode's preset back and drops its stored override", () => {
    useAiPrompt.getState().setPrompt("optimize", "custom");
    useAiPrompt.getState().resetPrompt("optimize");
    expect(useAiPrompt.getState().prompts.optimize).toBe(PROMPT_PRESETS.optimize);
    expect(
      JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").optimize,
    ).toBeUndefined();
  });

  it("switching mode changes what the next turn asks with, and remembers the choice", () => {
    useAiPrompt.getState().setMode("qa");
    expect(useAiPrompt.getState().mode).toBe("qa");
    expect(useAiPrompt.getState().effectivePrompt()).toBe(PROMPT_PRESETS.qa);
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").mode).toBe("qa");
    useAiPrompt.getState().setMode("create");
    expect(JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}").mode).toBe("create");
  });

  it("does not let one mode's edit erase another's", () => {
    useAiPrompt.getState().setPrompt("create", "create text");
    useAiPrompt.getState().setPrompt("optimize", "optimize text");
    useAiPrompt.getState().setMode("qa");
    const stored = JSON.parse(localStorage.getItem("graph:ai-prompts") ?? "{}");
    expect(stored).toMatchObject({
      create: "create text",
      optimize: "optimize text",
      mode: "qa",
    });
  });

  it("migrates a pre-modes stored prompt into the qa mode", async () => {
    localStorage.clear();
    localStorage.setItem("graph:ai-prompt", "Old custom prompt.");
    vi.resetModules();
    const fresh = await import("./prompt");
    expect(fresh.useAiPrompt.getState().prompts.qa).toBe("Old custom prompt.");
    expect(fresh.useAiPrompt.getState().effectivePrompt("qa")).toBe("Old custom prompt.");
  });

  it("gives every mode its own fixed placeholder and only 现有图 a default request", () => {
    expect(new Set(Object.values(MODE_PLACEHOLDER_KEYS)).size).toBe(PROMPT_MODES.length);
    expect(DEFAULT_REQUEST_KEYS).toEqual({ optimize: "ai.modeInput.optimize" });
  });

  it("maps old modes and the custom prompt into the three new modes", async () => {
    localStorage.clear();
    localStorage.setItem(
      "graph:ai-prompts",
      JSON.stringify({ mode: "review", custom: "My old prompt." }),
    );
    vi.resetModules();
    const fresh = await import("./prompt");
    expect(fresh.useAiPrompt.getState().mode).toBe("optimize");
    expect(fresh.useAiPrompt.getState().prompts.qa).toBe("My old prompt.");
  });
});
