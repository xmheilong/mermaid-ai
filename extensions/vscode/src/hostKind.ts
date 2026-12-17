/**
 * Which editor or app this extension host is running in.
 *
 * CodeBuddy is a VS Code fork: the same extension API, its own product name,
 * URI scheme and application folder. When Mermaid-AI runs inside CodeBuddy
 * itself, Generate stays on CodeBuddy's own agent and the project open in
 * this window — the engine choice is hidden and no other project (or the
 * home-directory window) is listed.
 */
export interface HostMarkers {
  appName?: string;
  uriScheme?: string;
  appRoot?: string;
}

/** True when the host is CodeBuddy rather than a separate VS Code. */
export function insideCodeBuddy(env: HostMarkers): boolean {
  return [env.appName, env.uriScheme, env.appRoot].some(
    (mark) => typeof mark === "string" && /codebuddy|buddycn/i.test(mark),
  );
}
