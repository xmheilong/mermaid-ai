import { useGraphStore } from "../store";
import { useLayoutStore } from "../layoutStore";

/**
 * Open the inspector for its label field after an explicit edit request
 * (double-click or the context menu's Rename / Edit label), even when plain
 * selection does not show the panel.
 */
export function revealInspector(id: string, target: "node" | "edge") {
  useGraphStore.getState().selectOnly(id, target);
  useLayoutStore.getState().setInspectorPeek(id);
  requestAnimationFrame(() => document.getElementById("inspector-label")?.focus());
}
