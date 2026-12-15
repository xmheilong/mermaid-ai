import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReactFlowProvider } from "@xyflow/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "../i18n/en";
import { useGraphStore } from "../store";
import type { AnyNode, FlowEdge } from "../model/types";
import { ContextMenu } from "./ContextMenu";
import { copyNow } from "../clipboard";

vi.mock("../clipboard", () => ({
  copyNow: vi.fn(),
  pasteFromMenu: vi.fn(),
}));

afterEach(cleanup);

beforeEach(() => {
  vi.mocked(copyNow).mockClear();
  useGraphStore.setState({
    kind: "flowchart",
    nodes: [
      {
        id: "a",
        type: "shape",
        position: { x: 0, y: 0 },
        data: { label: "A", shape: "square", direction: "TB" },
      } as unknown as AnyNode,
      {
        id: "b",
        type: "shape",
        position: { x: 200, y: 0 },
        data: { label: "B", shape: "square", direction: "TB" },
      } as unknown as AnyNode,
    ],
    edges: [
      {
        id: "e1",
        source: "a",
        target: "b",
        data: { points: [] },
        selected: true,
      } as unknown as FlowEdge,
    ],
    code: "flowchart TD\n  a[A] --> b[B]\n",
    aiDraft: "先看这条连线",
  });
});

describe("an edge's context menu", () => {
  it("offers copy and adds the selected text to the chat draft", async () => {
    const user = userEvent.setup();
    render(
      <ReactFlowProvider>
        <ContextMenu menu={{ x: 10, y: 10, target: "edge", id: "e1" }} onClose={() => {}} />
      </ReactFlowProvider>,
    );

    expect(screen.getByRole("menuitem", { name: en["menu.copy"] })).toBeTruthy();
    const addToChat = screen.getByRole("menuitem", { name: en["menu.addToChat"] });
    await user.click(addToChat);
    expect(copyNow).toHaveBeenCalledWith("text");
    expect(useGraphStore.getState().aiDraft).toBe("先看这条连线\na[A] --> b[B]");
  });
});
