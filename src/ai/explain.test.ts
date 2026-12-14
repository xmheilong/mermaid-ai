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
    expect(seen.options?.mode).toBe("read");
    expect(seen.chat?.[0].role).toBe("system");
    expect(seen.chat?.[0].content).toMatch(/plain prose/i);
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
});

describe("buildExplainChat", () => {
  it("says the diagram is empty instead of sending nothing", () => {
    const chat = buildExplainChat({ ...REQUEST, code: "   " });
    expect(chat[1].content).toContain("(the diagram is empty)");
  });
});
