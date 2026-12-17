import { useGraphStore } from "../store";
import { useLayoutStore } from "../layoutStore";

/**
 * Open the code dock and focus the inspector's label field after an explicit
 * edit request (double-click or the context menu's Rename / Edit label).
 */
export function revealInspector(id: string, target: "node" | "edge") {
  useGraphStore.getState().selectOnly(id, target);
  useLayoutStore.getState().setCodeOpen(true);
  useLayoutStore.getState().setInspectorOpen(true);
  requestAnimationFrame(() => document.getElementById("inspector-label")?.focus());
}
