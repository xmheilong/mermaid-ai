/**
 * An answer, split into the part that is read and the part that is drawn.
 *
 * A read turn answers in prose, and may end with one fenced ```mermaid block
 * proposing a different shape. The panel shows the prose as words, and the
 * block as both its source and a read-only picture. Nothing here is applied —
 * the split exists only so the panel knows which part goes where.
 */

/** A fenced block, however the model labels or indents it. */
const FENCE = /```([^\S\n]*)([A-Za-z0-9_+-]*)[^\S\n]*\n([\s\S]*?)```/g;

/**
 * A document's first line. A model that ignores the instruction to fence an
 * answer still starts it with one of these, which is what makes "this whole
 * answer is a diagram" decidable without a parser.
 */
const HEADER =
  /^\s*(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|C4\w*|architecture-beta|requirementDiagram|gantt|pie|mindmap|timeline|journey|quadrantChart|gitGraph|sankey-beta|xychart-beta|block-beta|packet-beta)\b/;

export interface AnswerParts {
  /** Everything that is not the diagram: the answer itself. */
  prose: string;
  /** The proposed document, when the answer contains one. */
  code: string | null;
}

export function splitAnswer(answer: string): AnswerParts {
  const blocks = [...answer.matchAll(FENCE)];
  // The last block is the one worth drawing: a model that thinks aloud first
  // may show an intermediate draft, and the answer is what comes last.
  const mermaid = [...blocks].reverse().find((block) => {
    const language = (block[2] ?? "").toLowerCase();
    const body = block[3] ?? "";
    return (
      (language === "mermaid" || language === "mmd" || language === "") && HEADER.test(body)
    );
  });
  if (mermaid) {
    const start = mermaid.index ?? 0;
    const end = start + mermaid[0].length;
    const prose = tidy(`${answer.slice(0, start)}\n${answer.slice(end)}`);
    return { prose, code: (mermaid[3] ?? "").trim() };
  }
  // No fence, but the whole answer is a document: show it as one.
  if (HEADER.test(answer)) return { prose: "", code: answer.trim() };
  return { prose: tidy(answer), code: null };
}

function tidy(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}
