import { describe, expect, it } from "vitest";
import { splitAnswer } from "./answer";

describe("an answer that may carry a diagram", () => {
  it("keeps the prose and takes the fenced block out of it", () => {
    const parts = splitAnswer(
      "Two branches leave the decision.\n\n```mermaid\nflowchart TD\n  a --> b\n```\n",
    );
    expect(parts.prose).toBe("Two branches leave the decision.");
    expect(parts.local).toBeNull();
    expect(parts.code).toBe("flowchart TD\n  a --> b");
  });

  it("accepts a block labelled mmd, or not labelled at all", () => {
    expect(splitAnswer("Why:\n```mmd\nflowchart LR\n  a --> b\n```").code).toBe(
      "flowchart LR\n  a --> b",
    );
    expect(splitAnswer("Why:\n```\nflowchart LR\n  a --> b\n```").code).toBe(
      "flowchart LR\n  a --> b",
    );
  });

  it("does not mistake a json block for a diagram", () => {
    const parts = splitAnswer('Here is the data:\n```json\n{"a": 1}\n```\nAnd that is all.');
    expect(parts.code).toBeNull();
    expect(parts.local).toBeNull();
    expect(parts.prose).toContain('{"a": 1}');
  });

  it("treats a bare document as the diagram", () => {
    expect(splitAnswer("flowchart TD\n  a --> b")).toEqual({
      prose: "",
      local: null,
      code: "flowchart TD\n  a --> b",
    });
  });

  it("takes the last block as the whole and the one before it as the local part", () => {
    const parts = splitAnswer(
      "Local:\n```mermaid\nflowchart TD\n  a --> b\n```\nWhole:\n```mermaid\nflowchart TD\n  a --> b\n  a --> c\n```",
    );
    expect(parts.local).toBe("flowchart TD\n  a --> b");
    expect(parts.code).toBe("flowchart TD\n  a --> b\n  a --> c");
    expect(parts.prose).toContain("Local:");
    expect(parts.prose).toContain("Whole:");
    expect(parts.prose).not.toContain("a --> c");
  });

  it("leaves plain prose alone", () => {
    const text = "The decision sends 'yes' to done and 'no' back to the start.";
    expect(splitAnswer(text)).toEqual({ prose: text, local: null, code: null });
  });

  it("collapses the blank lines a removed block leaves behind", () => {
    const parts = splitAnswer(
      "Before.\n\n```mermaid\nflowchart TD\n  a --> b\n```\n\n\nAfter.",
    );
    expect(parts.prose).toBe("Before.\n\nAfter.");
  });
});
