/**
 * The other kind of turn: a question about the diagram, answered in words.
 *
 * Generate's edit turn ends in a document that replaces the canvas. A
 * question ("读图", "解释一下", "why does this loop?") has no document to
 * hand back, so it takes this path instead: one prompt, no retries, no
 * parsing, and the answer is shown in the conversation while the drawing is
 * left exactly as it was.
 */
import { AiNotConfiguredError } from "./generate";
import type { AiProvider, AiRequest, ChatMessage, GenerateOptions } from "./types";

/**
 * What the model is asked to be. Short, because the diagram itself carries
 * the content; the instruction that matters is what *not* to do — propose a
 * document, or pretend the canvas will change.
 */
const SYSTEM = `You read Mermaid diagrams for the person looking at one in a diagram editor. Answer the question about the document below in the language it is asked in, as plain prose (short bullet points are fine, code fences are not). Do not rewrite the diagram, do not hand back a whole new document, and do not make edits: this answer does not change the canvas. If the diagram does not contain what the question assumes, say plainly that it does not.`;

/** One question about one document, as the chat a model reads. */
export function buildExplainChat(request: AiRequest): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: [
        `The open document is a ${request.kind}. It looks like this:`,
        "",
        request.code.trim() || "(the diagram is empty)",
        "",
        "Question:",
        request.request,
      ].join("\n"),
    },
  ];
}

/**
 * Answer the question, streaming the running text through `options.onToken`.
 * There is no validation and no retry: prose cannot fail to parse, and asking
 * again would only produce different prose.
 */
export async function explainDiagram(
  request: AiRequest,
  provider: AiProvider,
  options?: GenerateOptions,
): Promise<string> {
  if (!provider.available()) throw new AiNotConfiguredError();
  const answer = await provider.generate(buildExplainChat(request), {
    ...options,
    mode: "read",
    model: request.model,
  });
  return answer.trim();
}
