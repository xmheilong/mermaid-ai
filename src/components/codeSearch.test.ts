import { describe, expect, it } from "vitest";
import { findMatches } from "./codeSearch";

describe("findMatches", () => {
  const doc = "flowchart TD\n  flow --> flowchart\n  reflow\n";

  it("matches every occurrence literally and case-insensitively", () => {
    expect(findMatches(doc, "FLOW").map((m) => doc.slice(m.from, m.to))).toEqual([
      "flow",
      "flow",
      "flow",
      "flow",
    ]);
  });

  it("keeps only hits bounded by non-identifier characters when matching whole words", () => {
    const hits = findMatches(doc, "flow", true).map((m) => doc.slice(m.from, m.to));
    expect(hits).toEqual(["flow"]);
  });

  it("still treats CJK text as whole when surrounded by CJK", () => {
    const text = "这是流程图，流程说明";
    expect(findMatches(text, "流程", true)).toEqual([
      { from: 2, to: 4 },
      { from: 6, to: 8 },
    ]);
  });
});
