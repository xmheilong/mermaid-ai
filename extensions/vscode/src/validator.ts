import * as vscode from "vscode";
import { spawn } from "node:child_process";

/** What a validation answered: the code after any layout carry-over, the
 *  structure the parser saw, or why neither exists. */
export interface Validated {
  ok: boolean;
  code?: string;
  structure?: Record<string, unknown>;
  error?: string;
}

/**
 * Parsing, asked of a child process running the bundled app parser — no
 * panel, no tab, nothing on screen. The extension host has no DOM, so the
 * bundle (mermaid plus the model code, ~6 MB, inside the vsix) brings its
 * own: jsdom, shipped as the extension's dependency, installed by the entry
 * before mermaid is evaluated. It is the same `prepareDiagram` the stdio
 * MCP server answers with, so a write means the same thing either way.
 *
 * One question per process: a validation is rare enough that paying the
 * start-up each time beats owning a long-lived child's lifecycle, crashes
 * and restarts. `ELECTRON_RUN_AS_NODE` makes the extension host's own
 * executable the node that runs it — the same in a packaged install and in
 * a development host.
 */
export class Validator {
  private readonly entry: string;

  constructor(extensionUri: vscode.Uri) {
    this.entry = vscode.Uri.joinPath(extensionUri, "media", "validator", "entry.mjs").fsPath;
  }

  validate(code: string, existing: string | null): Promise<Validated> {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [this.entry], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      const done = (answer: Validated) => resolve(answer);
      const timer = setTimeout(() => {
        child.kill();
        done({ ok: false, error: "The validator timed out." });
      }, 30_000);
      child.stdout.on("data", (chunk: Buffer) => {
        out += String(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        err += String(chunk);
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        done({ ok: false, error: error.message });
      });
      child.on("close", (status) => {
        clearTimeout(timer);
        const line = out.split("\n").find((candidate) => candidate.trim() !== "");
        if (line) {
          try {
            done(JSON.parse(line) as Validated);
            return;
          } catch {
            // Fall through to the error below: an unparseable answer is a
            // failed validation, not a partial success.
          }
        }
        done({
          ok: false,
          error: err.trim() || `The validator exited with status ${String(status)}.`,
        });
      });
      child.stdin.write(`${JSON.stringify({ code, existing })}\n`);
      child.stdin.end();
    });
  }
}
