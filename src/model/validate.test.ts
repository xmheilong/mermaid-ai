import { describe, expect, it } from "vitest";
import { prepareDiagram } from "./validate";

const EXISTING =
  'flowchart TD\n  a["A"] --> b["B"]\n\n' +
  '%% graph:positions {"a":{"x":10,"y":20},"b":{"x":30,"y":40}}\n';

describe("prepareDiagram", () => {
  it("parses valid code and reports its structure", async () => {
    const prepared = await prepareDiagram('flowchart TD\n  a["A"] --> b["B"]\n', null);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.code).toContain('a["A"]');
    expect(prepared.structure.kind).toBe("flowchart");
    expect(prepared.structure.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(prepared.structure.edges).toHaveLength(1);
    expect(prepared.structure.hasManualLayout).toBe(false);
  });

  it("refuses code that does not parse, as an answer rather than a throw", async () => {
    const prepared = await prepareDiagram("flowchart TD\n  a --> --> b\n", null);
    expect(prepared.ok).toBe(false);
    if (prepared.ok) return;
    expect(prepared.error.length).toBeGreaterThan(0);
  });

  it("reports families it cannot edit the same way the servers do", async () => {
    const prepared = await prepareDiagram("gantt\n  title T\n  section S\n", null);
    expect(prepared.ok).toBe(false);
    if (prepared.ok) return;
    expect(prepared.error).toContain("Unsupported diagram type");
  });

  it("carries the file's manual layout over for the nodes that remain", async () => {
    const prepared = await prepareDiagram(
      'flowchart TD\n  a["A"] --> b["B"] --> c["C"]\n',
      EXISTING,
    );
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.code).toContain("%% graph:positions");
    expect(prepared.code).toContain('"a":{"x":10,"y":20}');
    // The new node has no stale position of its own.
    expect(prepared.code).not.toContain('"c":');
    expect(prepared.structure.hasManualLayout).toBe(true);
  });
});
