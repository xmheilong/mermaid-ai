/**
 * The webview's Generate calls, answered — without the `vscode` module, so
 * the repository's test runner can drive it with the real shared host
 * (aiCalls.test.ts). `ai.ts` is the glue that hands it a webview.
 *
 * A call is `{ type: "ai:call", callId, method, args }` and is answered with
 * `{ type: "ai:result", callId, ok, value | error }`; a chat streams its text
 * as `{ type: "ai:event", event }` while the call is still open. The method
 * names mirror the desktop's preload bridge (desktop/preload.cjs), so the
 * page's side (src/ai/hostBridge.ts) is the same for both hosts.
 */

/** The slice of the shared host this file calls; see src/ai/host/core.ts. */
export interface AiHostLike {
  setConnections(list: unknown[], locale?: unknown): Promise<void>;
  setSecret(id: string, field: string, value: string | null): Promise<void>;
  secretFields(id: string): Promise<string[]>;
  probe(id: string): Promise<unknown>;
  chat(
    requestId: string,
    id: string,
    model: string,
    messages: unknown[],
    emit: (event: unknown) => void,
  ): Promise<void>;
  cancel(requestId: string): void;
  signIn(id: string, emit: (event: unknown) => void): Promise<void>;
  cancelSignIn(id: string): void;
  signOut(id: string): Promise<void>;
  authStatus(id: string): Promise<unknown>;
  importSecretFile(id: string, field: string): Promise<unknown>;
  authorizeVaultSecret(id: string, field: string): Promise<unknown>;
  vaultAuthorized(id: string): Promise<unknown>;
}

export interface Call {
  type?: unknown;
  callId?: unknown;
  method?: unknown;
  args?: unknown;
}

/** Which host the webview is in, so the page can lock itself to CodeBuddy. */
export interface HostInfoLike {
  insideCodeBuddy: boolean;
}

/**
 * The other engine the extension host carries: CodeBuddy's own agent, spoken
 * to over ACP by `acp.ts`. It keeps no connections and no secrets — the IDE
 * is already signed in — so it is not part of `AiHostLike`.
 */
/** The agents that speak ACP through this extension. */
export type AcpEngine = "codebuddy" | "opencode";

export interface AcpLike {
  status(engine: AcpEngine): Promise<{ available: boolean; detail: string }>;
  /** The conversations the Generate panel can choose from, grouped by project. */
  sessions(engine: AcpEngine, document?: string): Promise<unknown>;
  /** Remember which conversation this document writes into. */
  choose(engine: AcpEngine, choice: unknown, document?: string): Promise<void>;
  chat(
    engine: AcpEngine,
    requestId: string,
    messages: unknown[],
    emit: (event: unknown) => void,
    document?: string,
  ): Promise<void>;
  cancel(engine: AcpEngine, requestId: string): void;
}

/** The engine named by a call, defaulting to the one the panel always had. */
function acpEngine(value: unknown): AcpEngine {
  return value === "opencode" ? "opencode" : "codebuddy";
}

/** The page's active-document bucket, when it named one. */
function acpDocument(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export async function answerCall(
  host: () => AiHostLike,
  msg: Call,
  post: (message: unknown) => void,
  acp?: AcpLike,
  info?: () => HostInfoLike,
): Promise<void> {
  if (msg?.type !== "ai:call" || typeof msg.callId !== "number") return;
  const args = Array.isArray(msg.args) ? (msg.args as unknown[]) : [];
  const reply = (ok: boolean, payload: { value?: unknown; error?: string }) =>
    post({ type: "ai:result", callId: msg.callId, ok, ...payload });
  try {
    const h = host();
    let value: unknown;
    switch (msg.method) {
      case "hostInfo":
        value = info ? info() : { insideCodeBuddy: false };
        break;
      case "setConnections":
        value = await h.setConnections(Array.isArray(args[0]) ? args[0] : [], args[1]);
        break;
      case "setSecret":
        value = await h.setSecret(
          String(args[0]),
          String(args[1]),
          args[2] === null ? null : String(args[2]),
        );
        break;
      case "secretFields":
        value = await h.secretFields(String(args[0]));
        break;
      case "canKeepSecrets":
        // SecretStorage always has a backend; VS Code chooses it.
        value = true;
        break;
      case "probe":
        value = await h.probe(String(args[0]));
        break;
      case "chat":
        value = await h.chat(
          String(args[0]),
          String(args[1]),
          String(args[2]),
          Array.isArray(args[3]) ? args[3] : [],
          (event) => post({ type: "ai:event", event }),
        );
        break;
      case "cancel":
        h.cancel(String(args[0]));
        break;
      // OAuth: progress streams as ai:event like a chat's text; the tokens
      // stay in the extension host.
      case "signIn":
        value = await h.signIn(String(args[0]), (event) => post({ type: "ai:event", event }));
        break;
      case "cancelSignIn":
        h.cancelSignIn(String(args[0]));
        break;
      case "signOut":
        value = await h.signOut(String(args[0]));
        break;
      case "authStatus":
        value = await h.authStatus(String(args[0]));
        break;
      case "importSecretFile":
        value = await h.importSecretFile(String(args[0]), String(args[1]));
        break;
      case "authorizeVaultSecret":
        value = await h.authorizeVaultSecret(String(args[0]), String(args[1]));
        break;
      case "vaultAuthorized":
        value = await h.vaultAuthorized(String(args[0]));
        break;
      case "acpStatus": {
        const engine = acpEngine(args[0]);
        value = acp
          ? await acp.status(engine)
          : { available: false, detail: "No agent is available here." };
        break;
      }
      case "acpSessions": {
        const engine = acpEngine(args[0]);
        if (!acp) throw new Error("No agent is available here.");
        value = await acp.sessions(engine, acpDocument(args[1]));
        break;
      }
      case "acpChoose": {
        const engine = acpEngine(args[0]);
        if (!acp) throw new Error("No agent is available here.");
        await acp.choose(engine, args[1], acpDocument(args[2]));
        break;
      }
      case "acpChat": {
        const engine = acpEngine(args[0]);
        if (!acp) throw new Error("No agent is available here.");
        value = await acp.chat(
          engine,
          String(args[1]),
          Array.isArray(args[2]) ? args[2] : [],
          (event) => post({ type: "ai:event", event }),
          acpDocument(args[3]),
        );
        break;
      }
      case "acpCancel": {
        const engine = acpEngine(args[0]);
        acp?.cancel(engine, String(args[1]));
        break;
      }
      default:
        throw new Error("Unknown call.");
    }
    reply(true, { value });
  } catch (err) {
    reply(false, { error: err instanceof Error ? err.message : String(err) });
  }
}
