import { describe, expect, it } from "vitest";
import { storedLayout, withDerivedSizes, withStoredLooks } from "./graph";
import { parseDiagram } from "./model/diagram";
import { render } from "./render/fromCode";

/**
 * A document's comments put back onto a fresh parse: the same everywhere the
 * document is drawn, or the canvas, the import preview and the renderer each
 * draw a different picture of one file.
 */

const BENT = `flowchart LR
  a["A"] --> b["B"]
%% graph:positions {"a":{"x":0,"y":0},"b":{"x":400,"y":200}}
%% graph:waypoints {"a>b":[[250,20],[250,220]]}
%% graph:edges {"a>b":{"route":"curved"}}
`;

describe("what a document says about its own drawing", () => {
  it("puts each connection's corners and style back on", async () => {
    const parsed = await parseDiagram(BENT);
    const { edges } = withStoredLooks(BENT, parsed.nodes, parsed.edges);
    expect(edges[0].data?.points).toEqual([
      { x: 250, y: 20 },
      { x: 250, y: 220 },
    ]);
    expect(edges[0].data?.style?.route).toBe("curved");
  });

  it("leaves a document with nothing stored as it was parsed", async () => {
    const plain = 'flowchart LR\n  a["A"] --> b["B"]\n';
    const parsed = await parseDiagram(plain);
    const out = withStoredLooks(plain, parsed.nodes, parsed.edges);
    expect(out.edges).toBe(parsed.edges);
    expect(out.nodes).toBe(parsed.nodes);
  });

  it("is drawn by the renderer through the corners, as on the canvas", async () => {
    // mermaid-mcp-canvas-render drew the connection afresh, ignoring where it was bent.
    const { svg } = await render(BENT);
    const d = svg.match(/<path class="e" d="([^"]+)"/)![1];
    expect(d).toContain("250,");
  });
});

describe("whether a stored arrangement is one to honour", () => {
  const arranged = `flowchart LR
  a["A"] --> b["B"]
%% graph:positions {"a":{"x":0,"y":0},"b":{"x":300,"y":0}}
%% graph:waypoints {"a>b":[[200,20]]}
%% graph:arranged
`;
  const residue = `flowchart LR
  a["A"] --> b["B"]
%% graph:positions {"a":{"x":0,"y":0},"b":{"x":300,"y":0}}
%% graph:waypoints {"a>b":[[200,20]]}
`;

  it("takes a comment the user's own arrangement wrote", async () => {
    const parsed = await parseDiagram(arranged);
    const layout = storedLayout(arranged, "flowchart");
    expect(layout.stale).toBe(false);
    expect(layout.positions?.a).toEqual({ x: 0, y: 0 });
    expect(parsed.nodes).toHaveLength(2);
  });

  it("throws away corners nobody arranged — the residue of a derived layout", () => {
    expect(storedLayout(residue, "flowchart")).toEqual({ positions: null, stale: true });
  });

  it("leaves an imported family's corners alone, arranged or not", () => {
    const layout = storedLayout(residue, "class");
    expect(layout.stale).toBe(false);
    expect(layout.positions).not.toBeNull();
  });

  it("has nothing to say about a document with no comment", () => {
    const plain = 'flowchart LR\n  a["A"] --> b["B"]\n';
    expect(storedLayout(plain, "flowchart")).toEqual({ positions: null, stale: false });
  });

  it("drops the corners routed for places that were thrown away", async () => {
    const parsed = await parseDiagram(residue);
    const out = withStoredLooks(residue, parsed.nodes, parsed.edges, { waypoints: false });
    expect(out.edges[0].data?.points).toBeUndefined();
  });
});

describe("the sizes an arrangement takes from the code", () => {
  it("fills in the size of every box the comment only placed", () => {
    const stored = { a: { x: 0, y: 0 }, b: { x: 300, y: 0 } };
    const derived = { a: { x: 9, y: 9, w: 120, h: 40 }, b: { x: 9, y: 9, w: 180, h: 80 } };
    expect(withDerivedSizes(stored, derived)).toEqual({
      a: { x: 0, y: 0, w: 120, h: 40 },
      b: { x: 300, y: 0, w: 180, h: 80 },
    });
  });

  it("keeps a size the user chose", () => {
    const stored = { a: { x: 0, y: 0, w: 240, h: 90 } };
    const derived = { a: { x: 9, y: 9, w: 120, h: 40 } };
    expect(withDerivedSizes(stored, derived).a).toEqual({ x: 0, y: 0, w: 240, h: 90 });
  });

  it("leaves a box the render did not measure at its corner alone", () => {
    const stored = { a: { x: 0, y: 0 } };
    expect(withDerivedSizes(stored, undefined)).toBe(stored);
    expect(withDerivedSizes(stored, { a: { x: 0, y: 0 } })).toEqual({ a: { x: 0, y: 0 } });
  });
});
