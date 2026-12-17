/**
 * An answer, split into the part that is read and the diagrams it is drawn with.
 *
 * A read turn answers in prose, and may carry two fenced ```mermaid blocks:
 * first a local block — only the part the change touches, for reference — and
 * last the whole document it proposes. The panel shows both as source and a
 * read-only picture; only the whole block can be applied, and only when the
 * person clicks Apply. Nothing here applies anything — the split exists only
 * so the panel knows which part goes where.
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
  /** Everything that is not a diagram: the answer itself. */
  prose: string;
  /** The affected part, when the answer shows one beside the whole — reference only. */
  local: string | null;
  /** The proposed document — the only part that can be applied. */
  code: string | null;
}

interface MermaidBlock {
  start: number;
  end: number;
  body: string;
}

export function splitAnswer(answer: string): AnswerParts {
  const blocks: MermaidBlock[] = [];
  for (const match of answer.matchAll(FENCE)) {
    const language = (match[2] ?? "").toLowerCase();
    const raw = match[3] ?? "";
    if ((language === "mermaid" || language === "mmd" || language === "") && HEADER.test(raw)) {
      const start = match.index ?? 0;
      blocks.push({ start, end: start + match[0].length, body: raw.trim() });
    }
  }
  // The last block is the answer: a model that thinks aloud first may show an
  // intermediate draft, and the whole document it proposes is what comes last.
  // With a block before it, that one is the local reference it put first.
  const whole = blocks.at(-1);
  if (whole) {
    const local = blocks.length >= 2 ? blocks[blocks.length - 2] : undefined;
    const drawn = local ? [local, whole] : [whole];
    // Remove the blocks that were taken out, back to front so earlier indexes
    // still line up, and keep any other block in the prose.
    let text = answer;
    for (const block of [...drawn].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, block.start) + text.slice(block.end);
    }
    return { prose: tidy(text), local: local?.body ?? null, code: whole.body };
  }
  // No fence, but the whole answer is a document: show it as one.
  if (HEADER.test(answer)) return { prose: "", local: null, code: answer.trim() };
  return { prose: tidy(answer), local: null, code: null };
}

function tidy(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}
