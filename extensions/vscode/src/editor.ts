import * as vscode from "vscode";
import { attachAi } from "./ai";
import { webviewHtml } from "./webview";

/** The custom editor's id, as `package.json` contributes it. */
export const VIEW_TYPE = "mermaid-ai.editor";

/**
 * Mermaid-AI as an editor for `.mmd` files.
 *
 * A `CustomTextEditorProvider` rather than a `CustomEditorProvider`, because
 * a Mermaid file *is* text and VS Code should keep owning it: the dirty dot,
 * undo, save, the diff against HEAD and everything git-shaped come from the
 * `TextDocument`, and this only has to draw it and hand edits back. Nothing
 * here touches the disk.
 *
 * Registered at `priority: "option"`, so opening a `.mmd` still gives the
 * text editor — the canvas is a way to look at the file, not a replacement
 * for reading it.
 */
export class MermaidCanvasEditorProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = VIEW_TYPE;

  constructor(private readonly appRoot: vscode.Uri) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    panel.webview.options = {
      enableScripts: true,
      // The only directory the webview may read. The app is static files and
      // asks for nothing outside itself, so this is the whole of it.
      localResourceRoots: [this.appRoot],
    };
    panel.webview.html = await webviewHtml(panel.webview, this.appRoot);
    // Generate's calls, answered here so no secret ever enters the webview.
    const ai = attachAi(panel.webview, document.uri);

    /**
     * The text this side last wrote into the document.
     *
     * Without it the two sides chase each other: an edit from the canvas
     * changes the document, the document change is pushed back to the canvas,
     * and the canvas reports it as a fresh edit. Comparing the text rather
     * than counting edits means a change that arrives while one is in flight
     * is still noticed — it will not match.
     */
    let lastFromCanvas: string | null = null;

    const push = () =>
      void panel.webview.postMessage({ type: "load", code: document.getText() });

    // Edits made in VS Code's own text editor arrive one change at a time.
    // Forwarding each one immediately makes the webview re-parse mid-typing
    // and flash errors; wait for a pause, as a code editor's preview would.
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    const schedulePush = () => {
      if (pushTimer !== undefined) clearTimeout(pushTimer);
      pushTimer = setTimeout(() => {
        pushTimer = undefined;
        push();
      }, 300);
    };

    const applyFromCanvas = async (code: string) => {
      // The text as it will sit in the document: the write pads the final
      // newline, and `lastFromCanvas` has to name exactly what was written.
      // Storing the raw message here made the echo-guard below fail by one
      // newline whenever the canvas posted code that lacked one — an edge
      // click's corner-commit does — so every such write came back as a
      // spurious `load`, re-parsed the document, and threw the selection off.
      const written = code.endsWith("\n") ? code : `${code}\n`;
      if (written === document.getText()) return;
      lastFromCanvas = written;
      const edit = new vscode.WorkspaceEdit();
      // The whole document, replaced. A Mermaid file is small, and a canvas
      // edit is a re-serialization of the entire graph rather than a change
      // to a known range — there is no smaller truthful edit to make.
      edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), written);
      await vscode.workspace.applyEdit(edit);
    };

    const received = panel.webview.onDidReceiveMessage(
      (msg: { type?: string; code?: string; nodes?: unknown; kind?: string }) => {
        switch (msg?.type) {
          case "ready":
            // The canvas asks first: it loads its own last document from
            // storage, and the file has to arrive after that rather than be
            // overwritten by it.
            push();
            break;
          case "change":
            void applyFromCanvas(String(msg.code ?? ""));
            break;
        }
      },
    );

    const changed = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== document.uri.toString()) return;
      if (e.contentChanges.length === 0) return;
      // Our own edit coming back around.
      if (document.getText() === lastFromCanvas) return;
      schedulePush();
    });

    // Saving is the commit point for diagnostics: the webview turns an
    // unfinished preview into a hard error and refreshes the canvas once.
    const saved = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.toString() !== document.uri.toString()) return;
      void panel.webview.postMessage({ type: "saved" });
    });

    panel.onDidDispose(() => {
      if (pushTimer !== undefined) clearTimeout(pushTimer);
      received.dispose();
      ai.dispose();
      changed.dispose();
      saved.dispose();
    });
  }
}
