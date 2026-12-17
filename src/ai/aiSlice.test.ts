import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGraphStore } from "../store";
import { fakeProvider } from "./fake";
import { splitAnswer } from "./answer";
import { PROMPT_PRESETS, useAiPrompt } from "./prompt";
import { DEFAULT_AI_MODEL } from "./types";

const START = "flowchart TD\n  a[Start] --> b[Done]\n";

async function waitFor(cond: () => boolean, timeout = 8000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("timed out waiting for the store");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// The first layout pass drags Mermaid and the ELK engine into memory, which
// can outrun Vitest's default ten-second hook budget on a cold cache.
beforeEach(async () => {
  useGraphStore.setState({
    aiOpen: false,
    aiModel: DEFAULT_AI_MODEL,
    aiTurns: [],
    aiDocId: null,
  });
  await useGraphStore.getState().applyCode(START);
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Generate conversation slice", () => {
  it("starts shut, on the small model, with no conversation", () => {
    const s = useGraphStore.getState();
    expect(s.aiOpen).toBe(false);
    expect(s.aiTurns).toEqual([]);
    expect(s.aiModel).toBe("qwen2.5-coder-0.5b");
  });

  it("the toolbar can open and the panel can close", () => {
    useGraphStore.getState().setAiOpen(true);
    expect(useGraphStore.getState().aiOpen).toBe(true);
    useGraphStore.getState().setAiOpen(false);
    expect(useGraphStore.getState().aiOpen).toBe(false);
  });

  it("runs the model and lands the answer as a done turn", async () => {
    const run = useGraphStore.getState().aiGenerate("make the checkout clearer");
    const fresh = useGraphStore.getState();
    expect(fresh.aiTurns).toHaveLength(1);
    // (The first tokens arrive within the same tick, so the answer is not
    // necessarily empty here — but the bubble is still in progress.)
    expect(fresh.aiTurns[0]).toMatchObject({
      request: "make the checkout clearer",
      state: "working",
    });
    await run;
    const s = useGraphStore.getState();
    expect(s.aiTurns).toHaveLength(1);
    expect(s.aiTurns[0].state).toBe("done");
    expect(s.aiTurns[0].answer).toContain("```mermaid");
    expect(s.aiTurns[0].error).toBeNull();
  });

  it("leaves the drawing exactly as it was", async () => {
    const before = useGraphStore.getState().code;
    const beforeFit = useGraphStore.getState().fitSeq;
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    const s = useGraphStore.getState();
    // The answer is shown, not applied: the canvas belongs to the person.
    expect(s.code).toBe(before);
    expect(s.aiTurns[0].state).toBe("done");
    // Nor does it ask the canvas to re-fit around a drawing that did not change.
    expect(s.fitSeq).toBe(beforeFit);
  });

  it("splits its answer into words and the diagram it proposes", async () => {
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    const { prose, local, code } = splitAnswer(useGraphStore.getState().aiTurns[0].answer);
    expect(prose).toContain("Here is the shape");
    expect(local?.startsWith("flowchart TD")).toBe(true);
    expect(code?.startsWith("flowchart TD")).toBe(true);
  });

  it("applies the whole block on request and records undo", async () => {
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    const turn = useGraphStore.getState().aiTurns[0];
    await useGraphStore.getState().aiApply(turn.id);
    const applied = useGraphStore.getState();
    expect(applied.code).not.toBe(START);
    expect(applied.code).toContain("Decide");
    // The original drawing is one plain undo away.
    await useGraphStore.getState().undo();
    expect(useGraphStore.getState().code).toBe(START);
    // After undo, the same answer can be applied again.
    await useGraphStore.getState().aiApply(turn.id);
    expect(useGraphStore.getState().code).toContain("Decide");
  });

  it("does not show the model the positions comment", async () => {
    // A line of JSON coordinates is nothing the model can use, and a small
    // one shown it recites it back until it runs out of tokens.
    await useGraphStore
      .getState()
      .applyCode(START + '%% graph:positions {"a":{"x":0,"y":0},"b":{"x":0,"y":120}}\n');
    expect(useGraphStore.getState().code).toContain("%% graph:positions");
    const generate = vi.spyOn(fakeProvider, "generate");
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    const prompt = generate.mock.calls[0][0].map((m) => m.content).join("\n");
    expect(prompt).toContain("a[Start] --> b[Done]");
    expect(prompt).not.toContain("graph:positions");
  });

  it("a conversation threads its turns: each answer joins the thread", async () => {
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    await useGraphStore.getState().aiGenerate("a sign-in flow as a sequence diagram");
    const turns = useGraphStore.getState().aiTurns;
    expect(turns).toHaveLength(2);
    expect(turns[0].request).toBe("make the checkout clearer");
    expect(turns[1].state).toBe("done");
    // The second turn is answered against the same document: a follow-up
    // describes what would change, and still does not change it.
    expect(turns[1].answer).toContain("sequenceDiagram");
    expect(useGraphStore.getState().code).toBe(START);
    expect(turns.map((t) => t.id)).toEqual([...new Set(turns.map((t) => t.id))]);
  });

  it("sends the prompt edited for a mode with the next turn in that mode", async () => {
    const generate = vi.spyOn(fakeProvider, "generate");
    const prompts = {
      ...useAiPrompt.getState().prompts,
      qa: "Answer as a terse checklist.",
    };
    useAiPrompt.setState({ mode: "qa", prompts });
    try {
      await useGraphStore.getState().aiGenerate("why?");
      expect(generate.mock.calls[0][0][0]).toMatchObject({
        role: "system",
        content: "Answer as a terse checklist.",
      });
    } finally {
      useAiPrompt.setState({
        mode: "optimize",
        prompts: { ...useAiPrompt.getState().prompts, qa: PROMPT_PRESETS.qa },
      });
    }
  });

  it("asks with the preset prompt of the mode the composer is on", async () => {
    const generate = vi.spyOn(fakeProvider, "generate");
    useAiPrompt.setState({ mode: "create" });
    try {
      await useGraphStore.getState().aiGenerate("why?");
      expect(generate.mock.calls[0][0][0]).toMatchObject({
        role: "system",
        content: PROMPT_PRESETS.create,
      });
    } finally {
      useAiPrompt.setState({ mode: "optimize" });
    }
  });

  it("attaches the document only in optimize, never in create or qa", async () => {
    const generate = vi.spyOn(fakeProvider, "generate");
    try {
      useAiPrompt.setState({ mode: "optimize" });
      await useGraphStore.getState().aiGenerate("why?");
      expect(generate.mock.calls[0][0][1].content).toContain(START.trim());

      useAiPrompt.setState({ mode: "create" });
      await useGraphStore.getState().aiGenerate("draw a new one");
      expect(generate.mock.calls[1][0][1].content).toBe("draw a new one");

      useAiPrompt.setState({ mode: "qa" });
      await useGraphStore.getState().aiGenerate("what is a subgraph?");
      const qaChat = generate.mock.calls[2][0];
      expect(qaChat).toHaveLength(1);
      expect(qaChat[0]).toMatchObject({ role: "user", content: "what is a subgraph?" });
    } finally {
      useAiPrompt.setState({ mode: "optimize" });
    }
  });

  it("reports a failed turn and leaves the document alone", async () => {
    vi.spyOn(fakeProvider, "generate").mockRejectedValueOnce(new Error("the engine is down"));
    const before = useGraphStore.getState().code;
    await useGraphStore.getState().aiGenerate("why does this loop?");
    const turn = useGraphStore.getState().aiTurns[0];
    expect(turn.state).toBe("error");
    expect(turn.error).toBe("the engine is down");
    expect(useGraphStore.getState().code).toBe(before);
  });

  it("New conversation wipes the thread and leaves the document alone", async () => {
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    useGraphStore.getState().aiClear();
    expect(useGraphStore.getState().aiTurns).toEqual([]);
    expect(useGraphStore.getState().code).toBe(START);
  });

  it("Cancel stops a run without touching the document, and keeps the question", async () => {
    const run = useGraphStore.getState().aiGenerate("make the checkout clearer");
    useGraphStore.getState().aiCancel();
    await run;
    const s = useGraphStore.getState();
    expect(s.aiTurns).toHaveLength(1);
    expect(s.aiTurns[0].request).toBe("make the checkout clearer");
    expect(s.aiTurns[0].state).toBe("stopped");
    expect(s.aiTurns[0].answer).toBe("");
    expect(s.code).toBe(START);
  });

  it("Stop mid-answer keeps the question and the text that had streamed", async () => {
    const run = useGraphStore.getState().aiGenerate("make the checkout clearer");
    await waitFor(() => (useGraphStore.getState().aiTurns[0]?.answer.length ?? 0) > 0);
    const partial = useGraphStore.getState().aiTurns[0].answer;
    useGraphStore.getState().aiCancel();
    await run;
    const turn = useGraphStore.getState().aiTurns[0];
    expect(turn.request).toBe("make the checkout clearer");
    expect(turn.state).toBe("stopped");
    expect(turn.answer).toContain(partial);
    expect(useGraphStore.getState().code).toBe(START);
  });

  it("a new request cuts the running one off", async () => {
    const a = useGraphStore.getState().aiGenerate("make the checkout clearer");
    await new Promise((r) => setTimeout(r, 5));
    const b = useGraphStore.getState().aiGenerate("a sign-in flow as a sequence diagram");
    await b;
    await a;
    const turns = useGraphStore.getState().aiTurns;
    expect(turns).toHaveLength(2);
    expect(turns[0].request).toBe("make the checkout clearer");
    expect(turns[0].state).toBe("stopped");
    expect(turns[1].answer).toContain("sequenceDiagram");
    expect(turns[1].state).toBe("done");
  });

  it("settles the leaving document's thread as stopped when a switch cancels it", async () => {
    useGraphStore.getState().swapHistory("", "doc-a");
    const run = useGraphStore.getState().aiGenerate("make the checkout clearer");
    await waitFor(() => (useGraphStore.getState().aiTurns[0]?.answer.length ?? 0) > 0);
    useGraphStore.getState().swapHistory("doc-a", "doc-b");
    await run;
    expect(useGraphStore.getState().aiTurns).toEqual([]);
    useGraphStore.getState().swapHistory("doc-b", "doc-a");
    const turn = useGraphStore.getState().aiTurns[0];
    expect(turn.request).toBe("make the checkout clearer");
    expect(turn.state).toBe("stopped");
  });

  it("remembers the chosen model for the next run", async () => {
    useGraphStore.getState().setAiModel("qwen2.5-coder-1.5b");
    expect(useGraphStore.getState().aiModel).toBe("qwen2.5-coder-1.5b");
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    expect(useGraphStore.getState().aiTurns[0].state).toBe("done");
  });

  it("each document keeps its own conversation", async () => {
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    expect(useGraphStore.getState().aiTurns).toHaveLength(1);
    // A second document comes on screen through swapHistory, the one hook
    // every switch goes through.
    useGraphStore.getState().swapHistory("doc-a", "doc-b");
    expect(useGraphStore.getState().aiTurns).toEqual([]);
    expect(useGraphStore.getState().aiDocId).toBe("doc-b");
    await useGraphStore.getState().aiGenerate("a sign-in flow as a sequence diagram");
    expect(useGraphStore.getState().aiTurns).toHaveLength(1);
    // And back: the first document's thread comes back with it.
    useGraphStore.getState().swapHistory("doc-b", "doc-a");
    expect(useGraphStore.getState().aiTurns).toHaveLength(1);
    expect(useGraphStore.getState().aiTurns[0].request).toBe("make the checkout clearer");
  });

  it("switching to the document already here keeps the thread", async () => {
    useGraphStore.getState().swapHistory("", "doc-same");
    await useGraphStore.getState().aiGenerate("make the checkout clearer");
    expect(useGraphStore.getState().aiTurns).toHaveLength(1);
    useGraphStore.getState().swapHistory("doc-same", "doc-same");
    expect(useGraphStore.getState().aiTurns).toHaveLength(1);
  });

  it("each document keeps its own composer draft", () => {
    useGraphStore.getState().setAiDraft("half-typed request for the first");
    // Another document comes on screen: its composer starts empty, and the
    // half-typed text waits under the document that left the screen.
    useGraphStore.getState().swapHistory("doc-a", "doc-b");
    expect(useGraphStore.getState().aiDraft).toBe("");
    useGraphStore.getState().setAiDraft("for the second one");
    // And back: the first document's draft comes back with it, the way its
    // thread does — the Generate tab unmounts on every tab switch, so this
    // is what keeps typed text from vanishing.
    useGraphStore.getState().swapHistory("doc-b", "doc-a");
    expect(useGraphStore.getState().aiDraft).toBe("half-typed request for the first");
  });
});
