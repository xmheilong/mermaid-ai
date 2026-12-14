import { describe, expect, it } from "vitest";
import {
  isArranged,
  patchArranged,
  patchPositions,
  positionsLine,
  readPositions,
  stripPositions,
} from "./positions";

const BASE = 'flowchart TD\n  a["One"] --> b["Two"]\n';

describe("the positions comment", () => {
  it("reads the corners and sizes it wrote", () => {
    const code = patchPositions(BASE, { a: { x: 1, y: 2, w: 120, h: 40 } });
    expect(readPositions(code)).toEqual({ a: { x: 1, y: 2, w: 120, h: 40 } });
  });

  it("replaces an earlier comment instead of adding a second", () => {
    let code = patchPositions(BASE, { a: { x: 1, y: 2, w: 120, h: 40 } });
    code = patchPositions(code, { a: { x: 9, y: 9, w: 120, h: 40 } });
    expect(code.match(/graph:positions/g)).toHaveLength(1);
    expect(readPositions(code)?.a).toEqual({ x: 9, y: 9, w: 120, h: 40 });
  });

  it("removes the line when there is no arrangement to write", () => {
    const written = patchArranged(
      patchPositions(BASE, { a: { x: 1, y: 2, w: 120, h: 40 } }),
      true,
    );
    const code = patchPositions(written, {});
    expect(readPositions(code)).toBeNull();
    expect(isArranged(code)).toBe(false);
    expect(code).toBe(BASE);
  });

  it("keeps the marker inside the same comment run, so one fold covers both", () => {
    const code = patchArranged(patchPositions(BASE, { a: { x: 0, y: 0 } }), true);
    expect(code).toMatch(/%% graph:positions \{[^\n]*\}\n%% graph:arranged\n$/);
    // After the diagram itself there is the usual blank line.
    expect(patchArranged(BASE, true)).toMatch(/Two"\]\n\n%% graph:arranged\n$/);
  });

  it("marks an arrangement, once", () => {
    const once = patchArranged(BASE, true);
    const twice = patchArranged(once, true);
    expect(twice).toBe(once);
    expect(twice.match(/graph:arranged/g)).toHaveLength(1);
    expect(isArranged(twice)).toBe(true);
    expect(patchArranged(twice, false)).toBe(BASE);
  });

  it("keeps the document valid mermaid either way", () => {
    const code = patchPositions(patchArranged(BASE, true), { a: { x: 0, y: 0 } });
    expect(code).toBe(
      'flowchart TD\n  a["One"] --> b["Two"]\n\n%% graph:positions {"a":{"x":0,"y":0}}\n%% graph:arranged\n',
    );
  });

  it("leaves a document without a comment alone when there is nothing to write", () => {
    expect(patchPositions(BASE, {})).toBe(BASE);
    expect(stripPositions(BASE)).toBe(BASE);
  });

  it("rounds what it writes", () => {
    const line = positionsLine({ a: { x: 1.4, y: 2.6, w: 119.6, h: 40.2 } });
    expect(line).toBe('%% graph:positions {"a":{"x":1,"y":3,"w":120,"h":40}}');
  });
});
