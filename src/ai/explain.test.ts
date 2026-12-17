import { describe, expect, it } from "vitest";
import { buildExplainChat, explainDiagram } from "./explain";
import {
  DEFAULT_AI_MODEL,
  type AiProvider,
  type ChatMessage,
  type GenerateOptions,
} from "./types";

/**
 * The reading turn: one prompt about the document, the answer as prose, and
 * no attempt to turn it into a diagram.
 */

const REQUEST = {
  kind: "flowchart" as const,
  code: "flowchart TD\n  a[Start] --> b[Done]",
  request: "解释一下这个流程",
  model: DEFAULT_AI_MODEL,
};

function provider(answer: string, available = true) {
  const seen: { chat?: ChatMessage[]; options?: GenerateOptions } = {};
  const engine: AiProvider = {
    kind: "test",
    available: () => available,
    generate: async (chat, options) => {
      seen.chat = chat;
      seen.options = options;
      return answer;
    },
  };
  return { provider: engine, seen };
}

describe("explainDiagram", () => {
  it("asks about the document and returns the prose, trimmed", async () => {
    const { provider: p, seen } = provider("  两个节点，顺序执行。  ");
    const answer = await explainDiagram(REQUEST, p);
    expect(answer).toBe("两个节点，顺序执行。");
    expect(seen.chat?.[0].role).toBe("system");
    const system = seen.chat?.[0].content ?? "";
    expect(system).toMatch(/without changing it/i);
    // The answer may propose a diagram, but the prompt says plainly that it
    // is displayed and never applied, and that the canvas is the person's.
    expect(system).toMatch(/never say you changed/i);
    expect(system).toContain("```mermaid");
    // Said once: a second sentence about the read-only picture only gave the
    // model two versions of the same rule to reconcile.
    expect(system.match(/read-only/gi)).toHaveLength(1);
    // Tools are the borrowed agent's business (the ACP prompt says so); a
    // plain model has none, and does not need to be told about them.
    expect(system).not.toMatch(/call tools/i);
    const asked = seen.chat?.[1].content ?? "";
    expect(asked).toContain(REQUEST.code);
    expect(asked).toContain(REQUEST.request);
  });

  it("refuses when the provider has no model behind it", async () => {
    const { provider: p } = provider("", false);
    await expect(explainDiagram(REQUEST, p)).rejects.toMatchObject({
      name: "AiNotConfiguredError",
    });
  });

  it("asks with the custom system prompt when one is chosen", async () => {
    const { provider: p, seen } = provider("ok");
    await explainDiagram({ ...REQUEST, systemPrompt: "Answer in one short sentence." }, p);
    expect(seen.chat?.[0].content).toBe("Answer in one short sentence.");
  });

  it("sends no system message when the custom prompt is blank", async () => {
    const { provider: p, seen } = provider("ok");
    await explainDiagram({ ...REQUEST, systemPrompt: "   " }, p);
    expect(seen.chat?.map((m) => m.role)).toEqual(["user"]);
  });
});

describe("buildExplainChat", () => {
  it("says the diagram is empty instead of sending nothing", () => {
    const chat = buildExplainChat({ ...REQUEST, code: "   " });
    expect(chat[1].content).toContain("(the diagram is empty)");
  });

  it("sends only the request when the mode asks for no document", () => {
    const chat = buildExplainChat({
      ...REQUEST,
      attachDocument: false,
      code: REQUEST.code,
      request: "what is a subgraph?",
    });
    expect(chat[1].content).toBe("what is a subgraph?");
    expect(chat[1].content).not.toContain("The open document");
    expect(chat[1].content).not.toContain(REQUEST.code);
  });
});
