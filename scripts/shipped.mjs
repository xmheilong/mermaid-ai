/**
 * The dependency tree that actually ships inside `dist/`.
 *
 * `dependencies` is what npm installs for a consumer and what electron-builder
 * copies into the desktop package. The page itself is bundled by Vite, so its
 * libraries live in `devDependencies` to keep electron-builder from packing a
 * second copy of node_modules into `app.asar`; they still end up in `dist/`.
 * `shippedDependencies` names those direct libraries so the supply-chain gates
 * (audit, SBOM, notices) keep checking everything that ships.
 *
 * The tree is resolved through `package-lock.json` rather than `npm ls`:
 * deterministic, offline, and free of a subprocess on every platform.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function readProjectPackage(root) {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
}

export function readLockfile(root) {
  return JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
}

/** Direct packages whose contents reach the user's copy of the app. */
export function shippedDirectNames(pkg) {
  return [
    ...new Set([...Object.keys(pkg.dependencies ?? {}), ...(pkg.shippedDependencies ?? [])]),
  ].sort();
}

/** Node-style lookup within the lockfile's package map. */
function resolvePackage(packages, fromPath, name) {
  let base = fromPath;
  for (;;) {
    const candidate = `${base ? `${base}/` : ""}node_modules/${name}`;
    if (Object.hasOwn(packages, candidate)) return candidate;
    if (!base) return null;
    const marker = base.lastIndexOf("/node_modules/");
    base = marker === -1 ? "" : base.slice(0, marker);
  }
}

/**
 * Every lockfile package path reachable from the shipped direct packages,
 * including optional dependencies. Fails when a declared shipped package is
 * absent so a missing install cannot make the gates pass vacuously.
 */
export function shippedPackagePaths(pkg, lock) {
  const packages = lock.packages ?? {};
  const seen = new Set();
  const stack = [];
  for (const name of shippedDirectNames(pkg)) {
    const path = resolvePackage(packages, "", name);
    if (!path) {
      throw new Error(
        `Shipped dependency "${name}" is not in package-lock.json — run \`npm install\`.`,
      );
    }
    stack.push(path);
  }
  while (stack.length > 0) {
    const path = stack.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const meta = packages[path] ?? {};
    for (const field of ["dependencies", "optionalDependencies"]) {
      for (const dep of Object.keys(meta[field] ?? {})) {
        const resolved = resolvePackage(packages, path, dep);
        if (resolved && !seen.has(resolved)) stack.push(resolved);
      }
    }
  }
  return seen;
}
