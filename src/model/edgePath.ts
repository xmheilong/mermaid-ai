/**
 * The corners inside one of Mermaid's rendered edge paths.
 *
 * Mermaid draws a flowchart connection as a rounded polyline: its layout hands
 * `generateRoundedPath` an array of points — the two node faces and the
 * corners between them — and each interior point becomes `L` up to a tangent,
 * `Q` with the corner itself as the control, and `L` away again
 * (`mermaid`'s `rendering-elements/edges.js`). So the control points of the
 * `Q` commands *are* the corners, and reading them back gives the canvas the
 * exact route Mermaid drew: where a line turns is the difference between the
 * picture in the preview and the picture on the canvas, and no rule of thumb
 * ("turn twenty units after the source") survives parallel edges, detours
 * around a subgraph, or a line that comes in from the far side.
 *
 * The first and last vertices of the path are the node faces, and are not
 * taken: the canvas works those out from the boxes itself, and Mermaid's
 * terminal point stops short of the face to leave room for its arrowhead.
 *
 * Everything this cannot account for returns `null` rather than a guess —
 * a second subpath, a curve command, a relative coordinate — and the caller
 * falls back to routing the edge itself. A wrong corner is drawn; a missing
 * one is only the layout as it was before.
 */
import type { Point } from "../routing";

/**
 * The interior corners of `d`, in order, or `null` when the shape is not one
 * this knows how to read.
 *
 * A vertex earns its place by changing direction: the tangent points Mermaid
 * leaves on the straight runs and the collinear boundary points dagre leaves
 * along them are all going the same way they came, which is exactly what
 * makes them safe to drop — the canvas draws one straight run between two
 * corners, so it never needed them.
 */
export function edgeCorners(d: string): Point[] | null {
  // Only absolute M/L/Q. Anything else — a relative command, a cubic, a
  // closing path — means the renderer changed shape under us.
  if (/[A-Za-z]/.test(d.replace(/[MLQ]/g, ""))) return null;
  const commands = d.match(/[MLQ][^MLQ]*/g);
  if (!commands) return null;

  const vertices: Point[] = [];
  let moves = 0;
  for (const command of commands) {
    const op = command[0];
    const nums = (command.slice(1).match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    if (op === "M") {
      // More than one move is more than one subpath: a line jump rewritten as
      // a separate piece of path, or a shape this parser has no name for.
      if (++moves > 1 || nums.length < 2) return null;
      vertices.push({ x: nums[0], y: nums[1] });
    } else if (op === "L") {
      if (nums.length < 2 || nums.length % 2 !== 0) return null;
      for (let i = 0; i < nums.length; i += 2) vertices.push({ x: nums[i], y: nums[i + 1] });
    } else {
      // Q: the control point is the corner; the end point is where the
      // tangent resumes, and is filtered below like any other collinear one.
      if (nums.length < 4) return null;
      vertices.push({ x: nums[0], y: nums[1] }, { x: nums[2], y: nums[3] });
    }
  }

  // Consecutive duplicates (a clamped corner cut leaves them) would divide by
  // zero in the direction test below.
  const path: Point[] = [];
  for (const p of vertices) {
    const prev = path[path.length - 1];
    if (prev && Math.abs(prev.x - p.x) < 1e-6 && Math.abs(prev.y - p.y) < 1e-6) continue;
    path.push(p);
  }
  if (path.length < 3) return [];

  const corners: Point[] = [];
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1];
    const b = path[i];
    const c = path[i + 1];
    const d1x = b.x - a.x;
    const d1y = b.y - a.y;
    const d2x = c.x - b.x;
    const d2y = c.y - b.y;
    const l1 = Math.hypot(d1x, d1y);
    const l2 = Math.hypot(d2x, d2y);
    if (l1 < 1e-9 || l2 < 1e-9) continue;
    // Keeping anything that is not carrying straight on: a hairpin counts as
    // a corner even though its cross product is zero, so the test is on the
    // dot product — parallel and agreeing is the only thing being discarded.
    if (d1x * d2x + d1y * d2y < 0.999 * l1 * l2) corners.push(b);
  }
  return corners;
}
