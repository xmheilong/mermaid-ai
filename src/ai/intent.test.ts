import { describe, expect, it } from "vitest";
import { asksAboutDiagram } from "./intent";

/**
 * The line between "look at this" and "change this". The cost of getting it
 * wrong in one direction is a drawing rewritten under a question; in the
 * other, an edit answered in prose and never applied. An edit verb therefore
 * always wins.
 */

describe("asksAboutDiagram", () => {
  it.each([
    "读图",
    "解释一下这张图",
    "说明一下这个流程",
    "这个图是什么意思",
    "为什么这里要连到 Triage？",
    "看一下有没有问题",
    "帮我看看这个图",
    "读图，然后说一下风险",
    "explain this diagram",
    "why does the retry loop back to the agent?",
    "what does the store node do?",
    "walk me through the flow",
  ])("reads %s as a question", (request) => {
    expect(asksAboutDiagram(request)).toBe(true);
  });

  it.each([
    "加一个失败重试节点",
    "把 Triage 改成 On-call",
    "移除 ddd 节点",
    "解释一下，然后加一个重试",
    "为什么这样，顺便给 store 加个图标",
    "add a retry after failure",
    "rename b to Triage",
    "make the checkout clearer",
    "colour the retry step orange",
    "把 A 连到 B",
    "",
  ])("keeps %s an edit", (request) => {
    expect(asksAboutDiagram(request)).toBe(false);
  });
});
