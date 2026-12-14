import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useGraphStore } from "../store";
import { useLayoutStore } from "../layoutStore";
import { en } from "../i18n/en";
import type { AnyNode } from "../model/types";
import { Inspector } from "./Inspector";

afterEach(cleanup);

const shapeNode = {
  id: "a",
  type: "shape",
  position: { x: 0, y: 0 },
  data: { label: "Start", shape: "square", direction: "TB" },
  selected: true,
} as unknown as AnyNode;

beforeEach(() => {
  useGraphStore.setState({
    kind: "flowchart",
    nodes: [shapeNode],
    edges: [],
    code: 'flowchart TD\n  a["Start"]\n',
  });
  useLayoutStore.setState({ sourceTab: "code" });
});

/**
 * The diagram's own properties — its title, accessible title and
 * description — are part of the Mermaid source tab. They used to sit under
 * whichever tab was open, taking the bottom of the column from the chat
 * tab, which never showed the diagram's properties.
 */
describe("the diagram section's tab", () => {
  it("is shown under the Mermaid tab", () => {
    useGraphStore.setState({ nodes: [], edges: [] });
    render(<Inspector />);
    expect(screen.getByText(en["insp.diagramTitle"])).toBeTruthy();
  });

  it("leaves the column to the chat tab", () => {
    useGraphStore.setState({ nodes: [], edges: [] });
    useLayoutStore.setState({ sourceTab: "generate" });
    const { container } = render(<Inspector />);
    expect(container.firstChild).toBeNull();
  });

  it("still shows a selection's fields whichever tab is open", () => {
    useLayoutStore.setState({ sourceTab: "generate" });
    render(<Inspector />);
    expect(document.getElementById("inspector-label")).not.toBeNull();
  });
});

/**
 * The label field is controlled and re-renders from the store on every
 * keystroke. A conversion that trimmed each line took the space between two
 * words before the next character was typed, so "I went home" came out as
 * "Iwenthome". Both the node field and the edge field are checked: the node
 * one is a textarea, the edge one an input, and only the textarea went
 * through the lossy conversion.
 */
describe("the inspector's label field", () => {
  it("keeps the spaces between words in a node label", async () => {
    render(<Inspector />);
    const field = document.getElementById("inspector-label") as HTMLTextAreaElement;
    const user = userEvent.setup();
    await user.clear(field);
    await user.type(field, "I went home");
    expect(useGraphStore.getState().nodes[0].data.label).toBe("I went home");
  });

  it("keeps the spaces between words in an edge label", async () => {
    useGraphStore.setState({
      nodes: [],
      edges: [
        {
          id: "e1",
          source: "a",
          target: "b",
          data: { label: "", stroke: "normal", arrow: "arrow_point" },
          selected: true,
        },
      ],
      code: "flowchart TD\n  a --> b\n",
    });
    render(<Inspector />);
    const field = document.getElementById("inspector-label") as HTMLInputElement;
    const user = userEvent.setup();
    await user.click(field);
    await user.keyboard("I went home");
    expect(useGraphStore.getState().edges[0].data?.label).toBe("I went home");
  });
});

/**
 * A requirement's name is its identity, so a rename to a name another
 * requirement has is refused. The field has to say so by going back to the
 * name the requirement still has, not keep showing the one that was refused.
 */
describe("the inspector's requirement name field", () => {
  const req = (id: string, selected = false) =>
    ({
      id,
      type: "requirement",
      position: { x: 0, y: 0 },
      data: { label: id, reqType: "requirement", direction: "TB" },
      selected,
    }) as unknown as AnyNode;

  it("shows the name the requirement kept after a refused rename", async () => {
    useGraphStore.setState({
      kind: "requirement",
      nodes: [req("brake", true), req("speed")],
      edges: [],
      code: "requirementDiagram\n  requirement brake {\n  }\n  requirement speed {\n  }\n",
    });
    render(<Inspector />);
    const field = document.getElementById("inspector-label") as HTMLInputElement;
    const user = userEvent.setup();
    await user.clear(field);
    await user.type(field, "speed");
    await user.tab();
    expect(useGraphStore.getState().nodes.map((n) => n.id)).toEqual(["brake", "speed"]);
    expect((document.getElementById("inspector-label") as HTMLInputElement).value).toBe(
      "brake",
    );
  });
});
