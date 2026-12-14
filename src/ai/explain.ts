/**
 * The turn Generate runs: a question about the diagram, answered in words.
 *
 * There is no second path. The drawing is the person's, so an answer is never
 * a document — one prompt, no retries, no parsing, and the answer is shown in
 * the conversation while the canvas stays exactly as it was.
 */
import type { AiProvider, AiRequest, ChatMessage, GenerateOptions } from "./types";

/** No engine can answer: nothing is connected, or the local model is absent. */
export class AiNotConfiguredError extends Error {
  constructor() {
    super("No AI engine is available.");
    this.name = "AiNotConfiguredError";
  }
}

/**
 * What the model is asked to be. Short, and said once: the diagram itself
 * carries the content, and the one thing that must not be misunderstood is
 * that the answer is talk about the document — the document itself is the
 * person's, and only they can change it.
 */
const SYSTEM = `You read Mermaid diagrams for the person who drew them. Answer their question in the language they asked it in, as prose (short bullet points are fine), about the document below. That document is theirs: this answer changes nothing, so never say you changed it. If a different shape would explain your point better, end with one fenced \`\`\`mermaid block — it is shown beside the answer as a read-only picture, and only the person can apply it. If the document does not contain what the question assumes, say so plainly.`;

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
    model: request.model,
  });
  return answer.trim();
}
