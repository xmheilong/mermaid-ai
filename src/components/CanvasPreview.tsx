import { useEffect, useMemo, useRef, useState } from "react";
import {
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  Background,
  Controls,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import { ShapeNodeView, GroupNodeView } from "./ShapeNode";
import {
  ClassNodeView,
  EntityNodeView,
  MarkerDefs,
  RequirementNodeView,
  StateNodeView,
} from "./KindNodes";
import { MessageEdge, ParticipantNodeView } from "./SequenceView";
import { C4NodeView, JunctionNodeView, ServiceNodeView } from "./ArchView";
import { NoteNodeView } from "./NoteNode";
import { RoutedEdge } from "./RoutedEdge";
import { parseDiagram } from "../model/diagram";
import { derivePositions, withDerivedPoints } from "../layout/derive";
import {
  annotateParallel,
  placeNodes,
  storedLayout,
  withDerivedSizes,
  withStoredLooks,
} from "../store";
import { StaticGraphProvider } from "./GraphSource";
import { useT } from "../i18n";
import type { AnyNode, DiagramKind, FlowEdge } from "../model/types";
import { stacked } from "../stacking";
import { MIN_ZOOM } from "../zoom";

/**
 * The same node components the editor draws with, so the preview is not an
 * approximation of the canvas — it *is* the canvas, without the editing.
 */
const nodeTypes: NodeTypes = {
  shape: ShapeNodeView,
  group: GroupNodeView,
  state: StateNodeView,
  entity: EntityNodeView,
  class: ClassNodeView,
  participant: ParticipantNodeView,
  service: ServiceNodeView,
  junction: JunctionNodeView,
  c4: C4NodeView,
  requirement: RequirementNodeView,
  note: NoteNodeView,
};

const edgeTypes: EdgeTypes = {
  message: MessageEdge,
  // Drawn by the router like any other connection: it gives each its own
  // berth on the face and its own lane, as the exported SVG does. The arc
  // this used to be hung from React Flow's first handle, which is the left
  // face — so a connection to a node on the right left from behind its own
  // box and crossed it.
  parallel: RoutedEdge,
  routed: RoutedEdge,
};

/** A little air around the diagram, so it does not touch the frame. */
const FIT = { padding: 0.06, duration: 0 };

/**
 * The flow itself, inside the provider so it can re-fit once measured.
 *
 * React Flow measures nodes after the first paint, so the `fitView` it does
 * on mount is computed from nodes with no size — which is why a diagram
 * arrived off-centre and half out of frame. `onNodesInitialized` fires once
 * the real sizes are known, and that is the fit that counts.
 */
function Flow({
  nodes,
  edges,
  doubleClickZoom = true,
}: {
  nodes: AnyNode[];
  edges: FlowEdge[];
  doubleClickZoom?: boolean;
}) {
  const { fitView } = useReactFlow();
  const measured = useNodesInitialized();
  // Stacked as the canvas stacks them, or a box lying across two lanes is
  // hidden under both here as well.
  const layered = useMemo(() => stacked(nodes, edges), [nodes, edges]);

  useEffect(() => {
    if (!measured) return;
    void fitView(FIT);
    // A group is measured after the children that size it, so one fit on
    // `measured` can still be computed from a container that has not grown
    // yet. A second pass on the next frame catches that.
    const again = requestAnimationFrame(() => void fitView(FIT));
    return () => cancelAnimationFrame(again);
  }, [measured, fitView, nodes]);

  return (
    <ReactFlow
      nodes={layered.nodes}
      edges={layered.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={FIT}
      minZoom={MIN_ZOOM}
      // The canvas runs loose, and so must this: every handle a node offers
      // is a `source`, and without loose mode React Flow refuses to attach
      // an edge whose target handle is unnamed — which silently dropped
      // every connection and left a preview of boxes and nothing between.
      connectionMode={ConnectionMode.Loose}
      // Read-only: this is a preview, and an edit here would have nowhere to
      // go — the document has not been placed yet.
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      // Repurposed when a double-click is an "open"; kept otherwise, as it is
      // one of the ways a large drawing is read here.
      zoomOnDoubleClick={doubleClickZoom}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={18} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

/**
 * A read-only Mermaid-AI canvas for a Mermaid document. *
 * Shown beside Mermaid's own rendering because the two do not look alike, and
 * the one that matters when deciding whether to accept an import is the one
 * the diagram will actually be edited on. React Flow brings its own zoom and
 * pan, which is the other half of being able to judge a large drawing.
 */
export function CanvasPreview({
  code,
  doubleClickZoom = true,
  onStatus,
}: {
  code: string;
  /**
   * Whether a double-click zooms the drawing. Off when the caller wants the
   * double-click for something else — the Generate panel opens an answer on
   * the canvas with it — so React Flow does not swallow it as a zoom.
   */
  doubleClickZoom?: boolean;
  /**
   * Told once the code has been read: `true` when it parses (and can be laid
   * out), `false` when it would not draw — so a caller can hold back an Apply
   * button for a block that is broken. Sequence diagrams count as readable.
   */
  onStatus?: (ok: boolean) => void;
}) {
  const t = useT();
  const status = useRef(onStatus);
  useEffect(() => {
    status.current = onStatus;
  });
  // Keyed by the code they were built from, so a change shows the spinner
  // again without the effect having to reset state on the way in.
  const [graph, setGraph] = useState<{
    code: string;
    kind: DiagramKind;
    nodes: AnyNode[];
    edges: FlowEdge[];
  } | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  useEffect(() => {
    let alive = true;

    void (async () => {
      try {
        const parsed = await parseDiagram(code);
        // A sequence diagram is not laid out from geometry: its rows come
        // from the order of the messages, which lives in the store's
        // `seqItems` and not in the document. Drawing it here would put every
        // participant in a column with nothing between them, so the preview
        // says so and points at the rendering that can show it.
        if (parsed.kind === "sequence") {
          if (alive) {
            setGraph({ code, kind: "sequence", nodes: [], edges: [] });
            status.current?.(true);
          }
          return;
        }
        // The same order the editor uses: positions out of the document when
        // it carries them, ELK when it does not.
        // Exactly the order the editor uses. In particular the layout runs
        // over *placed* nodes, not the bare parse: ELK needs each node's size
        // to lay one out, and `placeNodes` is what gives it one. Handing it
        // the bare nodes — as this first did — laid every architecture
        // diagram out as a column of boxes overlapping their own groups.
        const layout = storedLayout(code, parsed.kind);
        const stored = layout.positions;
        let nodes = placeNodes(parsed.nodes, stored ?? {}, parsed.kind);
        // Same derivation as the editor's, so the preview in front of an
        // import is the picture that will actually open — Mermaid's own
        // geometry where it can be measured, corners for the lines and all.
        // An arrangement that came from the file keeps its places and takes
        // only the sizes the code asks for.
        const derived = await derivePositions(
          code,
          nodes,
          parsed.edges,
          parsed.direction,
          parsed.kind,
        );
        nodes = placeNodes(
          parsed.nodes,
          stored ? withDerivedSizes(stored, derived.positions) : derived.positions,
          parsed.kind,
        );
        // Its node looks, corners and connection styles too, or an imported
        // drawing's connections are routed from scratch here and look
        // nothing like they will on the canvas.
        const looked = withStoredLooks(code, nodes, parsed.edges, {
          waypoints: !layout.stale,
        });
        const edges = annotateParallel(
          parsed.kind,
          withDerivedPoints(looked.edges, stored ? undefined : derived?.edgePoints),
        );
        if (alive) {
          setGraph({ code, kind: parsed.kind, nodes: looked.nodes, edges });
          status.current?.(true);
        }
      } catch (err) {
        if (alive) {
          setError({ code, message: err instanceof Error ? err.message : String(err) });
          status.current?.(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [code]);

  if (error?.code === code) return <div className="preview-error">{error.message}</div>;
  if (graph?.code !== code) return <div className="palette-hint">{t("import.rendering")}</div>;
  if (graph.nodes.length === 0)
    return <div className="palette-hint">{t("import.noCanvas")}</div>;

  return (
    <ReactFlowProvider>
      {/* Arrowheads live in a defs block beside the flow, as they do on the
          canvas — an edge with no marker is an edge with no arrow. */}
      <MarkerDefs />
      {/* The edge components route from the whole graph, not from their own
          two endpoints, so they need to be told which graph this is. */}
      <StaticGraphProvider graph={{ nodes: graph.nodes, edges: graph.edges, kind: graph.kind }}>
        <Flow nodes={graph.nodes} edges={graph.edges} doubleClickZoom={doubleClickZoom} />
      </StaticGraphProvider>
    </ReactFlowProvider>
  );
}
