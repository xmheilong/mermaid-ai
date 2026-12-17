import { useGraphStore } from "./store";
import { buildExport, DEFAULT_EXPORT_OPTIONS, type ExportOptions } from "./export";
import { vscodeApi } from "./host";
import { hostDocId, patchDoc, readDocCode, useWorkspace, writeDocCode } from "./workspace";

/**
 * Embed mode: when loaded as `/?embed=1` inside an iframe, Mermaid-AI speaks a
 * small postMessage protocol with the host page (draw.io style):
 *
 *   host → mermaid-ai : { type: "load",   code }        load a mermaid diagram
 *                    { type: "getCode" }             ask for the current code
 *                    { type: "queryState" }          ask what the canvas holds
 *                    { type: "export", options? }    render an export
 *   mermaid-ai → host : { type: "ready" }               bridge is listening
 *                    { type: "loaded" }              load completed
 *                    { type: "change", code }        user edited (debounced);
 *                                                    only after the first load,
 *                                                    never the loaded text itself
 *                    { type: "code",   code }        reply to getCode; no
 *                                                    `code` before the first load
 *                    { type: "state", code, nodes }  reply to queryState: the
 *                                                    document as drawn, with
 *                                                    the nodes on the canvas
 *                    { type: "exported", format, dataUrl }
 *                    { type: "error",  message }
 *
 * `&pan=drag` makes a drag on the empty canvas pan the view, with the
 * selection rectangle on Shift + drag (see `embedDragPans`).
 *
 * The bridge is **default-deny**: the host must name itself with
 * `&origin=https://host.example` (comma-separate several). Diagram content is
 * only ever posted to an origin on that list. `origin=*` restores the old
 * answer-anyone behaviour and exists for local development only.
 *
 * The same protocol has a second transport. Inside a VS Code webview there is
 * no framing page to talk to — the extension host is on the other side of
 * `acquireVsCodeApi()` instead — so the messages are identical and only the
 * pipe differs. See `transport()` for why that one carries no allowlist.
 */

/**
 * The host, whichever kind it is: somewhere to post to, and a rule for which
 * arriving messages are really from it.
 */
interface Transport {
  post: (msg: Record<string, unknown>) => void;
  accepts: (e: MessageEvent) => boolean;
}

// Re-exported so `embed.ts` stays the one place callers ask about embedding;
// the answers live in a leaf module because `workspace.ts` needs them too and
// cannot import this one without a cycle. See `host.ts`.
export { embedDragPans, hostOwnsFile, inWebview, isEmbedded } from "./host";

/** Wildcard sentinel — accept and reply to any origin. Development only. */
export const ANY_ORIGIN = "*";

/**
 * Read the `origin` allowlist out of a query string.
 *
 * Returns `ANY_ORIGIN` for the explicit wildcard, a list of normalized
 * origins, or `null` when nothing usable was supplied — in which case the
 * bridge must not start. Malformed entries are dropped rather than silently
 * widening the allowlist.
 */
export function parseAllowedOrigins(search: string): string[] | typeof ANY_ORIGIN | null {
  const raw = new URLSearchParams(search).get("origin");
  if (raw === null || raw.trim() === "") return null;
  if (raw.trim() === ANY_ORIGIN) return ANY_ORIGIN;

  const origins: string[] = [];
  for (const entry of raw.split(",")) {
    const value = entry.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      // An allowlist entry must be a bare origin: scheme + host (+ port).
      // Anything with a path is a sign the host meant something else, and
      // matching it against `e.origin` would never succeed anyway.
      if (url.origin === "null" || url.origin !== value.replace(/\/$/, "")) continue;
      origins.push(url.origin);
    } catch {
      // Not a URL — drop it.
    }
  }
  return origins.length > 0 ? origins : null;
}

/**
 * The pipe to the host, or null when there is no host to speak to and the
 * bridge must stay shut.
 *
 * **Why the webview carries no allowlist.** An origin allowlist answers "which
 * of the pages that can reach me may read the diagram", and a framing page is
 * one of many — hence default-deny. A webview has no such ambiguity: it is the
 * top document, nothing may frame it, and the extension host that created it
 * is the only party on the other end of `acquireVsCodeApi`. There is no second
 * candidate to distinguish the first from, so there is nothing an allowlist
 * could exclude. What guards this pipe is the extension's `localResourceRoots`
 * and the webview CSP, not an origin string.
 */
function transport(): Transport | null {
  const vscode = vscodeApi();
  if (vscode) {
    return {
      post: (msg) => vscode.postMessage(msg),
      // Only the extension host can post into its own webview.
      accepts: () => true,
    };
  }

  if (window.parent === window) return null;
  const target = window.parent;

  const allowed = parseAllowedOrigins(location.search);
  if (allowed === null) {
    console.error(
      "[mermaid-ai] Embed bridge disabled: no valid `origin` parameter. " +
        "Load Mermaid-AI as `?embed=1&origin=https://your.app` so it knows which " +
        "origin may read and write the diagram. Use `origin=*` for local " +
        "development only.",
    );
    return null;
  }
  const anyOrigin = allowed === ANY_ORIGIN;
  if (anyOrigin) {
    console.warn(
      "[mermaid-ai] Embed bridge running with `origin=*`: any page framing " +
        "Mermaid-AI can read and modify the diagram. Do not use this in production.",
    );
  }

  return {
    /**
     * Post to every allowed origin. `postMessage` only delivers when the
     * frame's actual origin matches the target, so naming several is safe —
     * at most one of them can receive it.
     */
    post: (msg) => {
      if (anyOrigin) {
        target.postMessage(msg, ANY_ORIGIN);
        return;
      }
      for (const origin of allowed) target.postMessage(msg, origin);
    },
    accepts: (e) => e.source === target && (anyOrigin || allowed.includes(e.origin)),
  };
}

export function initEmbedBridge(): void {
  const host = transport();
  if (!host) return;
  const post = host.post;

  // `change` means the user edited the host's document. Before the first
  // `load` the canvas holds Mermaid-AI's own starting diagram, and while a load
  // is applying the new code is the host's own text: neither is an edit, and
  // a host that saves every `change` would write them into its file.
  let hostLoaded = false;
  let loading = false;
  // Only the latest `load` may end the loading state: an older one finishing
  // after it would otherwise mute or swallow edits to the newer document.
  let loadToken = 0;
  let last = useGraphStore.getState().code;
  let timer: ReturnType<typeof setTimeout> | undefined;

  window.addEventListener("message", (e: MessageEvent) => {
    if (!host.accepts(e)) return;
    const msg = e.data as { type?: unknown; code?: unknown; options?: unknown };
    if (!msg || typeof msg.type !== "string") return;
    const s = useGraphStore.getState();
    void (async () => {
      try {
        switch (msg.type) {
          case "load": {
            const token = ++loadToken;
            loading = true;
            // Whatever was pending belongs to the document being replaced.
            // Cleared now, not after the load: a slow layout would let it
            // fire mid-load and send the old text over the host's new one.
            clearTimeout(timer);
            try {
              const owner = hostDocId();
              if (owner && useWorkspace.getState().activeId !== owner) {
                // The host's file, but not the document on screen (one opened
                // from an answer). Store it for the host's document and leave
                // the canvas alone; switching back will pick it up.
                writeDocCode(owner, String(msg.code ?? ""));
                patchDoc(owner, { updatedAt: Date.now() });
              } else {
                const code = String(msg.code ?? "");
                const first = !hostLoaded;
                // The first load replaces Mermaid-AI's own starting diagram;
                // later pushes are edits in the host's text editor, so they
                // get the same soft preview semantics as typing here.
                await s.applyCode(
                  code,
                  first ? { record: true } : { record: false, editing: true, preview: true },
                );
              }
            } finally {
              if (token === loadToken) loading = false;
            }
            if (token === loadToken) {
              last = useGraphStore.getState().code;
              hostLoaded = true;
            }
            // Every load is answered, even one a newer load overtook.
            post({ type: "loaded" });
            break;
          }
          case "saved": {
            // The host saved its document: commit the pending preview as a
            // diagnostic, the way leaving the editor here does.
            if (!hostLoaded) break;
            const owner = hostDocId();
            if (owner && useWorkspace.getState().activeId !== owner) break;
            await useGraphStore.getState().checkCode();
            break;
          }
          case "getCode": {
            // Before the first load there is no document of the host's to
            // report — the canvas is empty — and a host that saves the reply
            // would write an empty diagram over its file.
            if (!hostLoaded) {
              post({ type: "code" });
              break;
            }
            const owner = hostDocId();
            // The host asks about its own file, which is not necessarily the
            // document on screen when a local one is showing.
            const code =
              owner && useWorkspace.getState().activeId !== owner
                ? (readDocCode(owner) ?? "")
                : s.code;
            post({ type: "code", code });
            break;
          }
          case "queryState": {
            // What the extension's bridge asks an open canvas: the document
            // as it is drawn here — code, kind, parse trouble and the nodes
            // on screen — so an outside observer can answer "is the picture
            // showing my file?" without driving the UI.
            const state = useGraphStore.getState();
            post({
              type: "state",
              code: state.code,
              kind: state.kind,
              parseError: state.parseError,
              nodes: state.nodes.map((n) => ({
                id: n.id,
                label: (n.data as { label?: string }).label ?? "",
              })),
            });
            break;
          }
          case "export": {
            const opts = {
              ...DEFAULT_EXPORT_OPTIONS,
              ...((msg.options as Partial<ExportOptions>) ?? {}),
            };
            const dataUrl = await buildExport(opts, s.nodes, s.code, {
              edges: s.edges,
              kind: s.kind,
              classDefs: s.classDefs,
            });
            post({ type: "exported", format: opts.format, dataUrl });
            break;
          }
        }
      } catch (err) {
        post({ type: "error", message: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  // Push edits to the host, debounced — but only the host's own document. A
  // document opened from an answer is local: switching to it or editing it
  // must not reach the file the host has open.
  useGraphStore.subscribe((state) => {
    if (state.code === last) return;
    last = state.code;
    if (!hostLoaded || loading) return;
    const owner = hostDocId();
    if (owner && useWorkspace.getState().activeId !== owner) return;
    // Name the text now. A switch to a local document replaces `last`, and a
    // timer that read it when it fired would send the local document's code
    // to the file the host still has open.
    const pending = last;
    clearTimeout(timer);
    timer = setTimeout(() => post({ type: "change", code: pending }), 300);
  });

  post({ type: "ready" });
}
