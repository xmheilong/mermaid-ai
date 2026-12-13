import { describe, expect, it } from "vitest";
import { edgeCorners } from "./edgePath";

/**
 * The strings are Mermaid's own output, captured from a render — the parser
 * is answering for the shapes the canvas will actually be handed, not for
 * shapes invented here.
 */
describe("edgeCorners", () => {
  it("has no corners in a straight line", () => {
    expect(edgeCorners("M164,34.5L200,34.5")).toEqual([]);
  });

  it("reads the two corners of an offset run", () => {
    // D → C in a flowchart LR: leave the source, turn at source+20, run
    // vertically, turn onto the target's row, go in.
    expect(
      edgeCorners(
        "M356,106.08333333333334L368.9289321881345,106.08333333333334" +
          "Q376,106.08333333333334 376,99.01226552146787" +
          "L376,78.32106781186548Q376,71.25 383.0710678118655,71.25" +
          "L530.015625,71.25",
      ),
    ).toEqual([
      { x: 376, y: 106.08333333333334 },
      { x: 376, y: 71.25 },
    ]);
  });

  it("drops the collinear boundary points a straight run carries", () => {
    // The same edge as above but with dagre's mid-run point in the middle.
    const withBoundary = edgeCorners(
      "M164,12L238,12L308,12" + "Q316,12 316,20L316,60Q316,68 324,68L400,68",
    );
    expect(withBoundary).toEqual([
      { x: 316, y: 12 },
      { x: 316, y: 68 },
    ]);
  });

  it("keeps both corners of a clamped pair, discarding the tangent between", () => {
    // Parallel A → B: two corners a few units apart, whose cuts clamp against
    // the short segment and leave a duplicate vertex behind.
    expect(edgeCorners("M164,41L200,41Q204,41 204,37L204,37Q204,33 208,33L238,33")).toEqual([
      { x: 204, y: 41 },
      { x: 204, y: 33 },
    ]);
  });

  it("refuses a shape it does not know", () => {
    expect(edgeCorners("M10,10C20,20 30,30 40,40")).toBeNull(); // a cubic
    expect(edgeCorners("M10,10l5,5")).toBeNull(); // relative
    expect(edgeCorners("M10,10L20,10M30,30L40,30")).toBeNull(); // two subpaths
    expect(edgeCorners("M10,10")).toEqual([]); // a move and nothing after it
  });

  it("treats a hairpin as a corner, not as a straight run", () => {
    expect(edgeCorners("M0,0L10,0L0,0L0,10")).toEqual([
      { x: 10, y: 0 },
      { x: 0, y: 0 },
    ]);
  });
});
