/**
 * The entry the host processes load, built to `dist-host/ai-host.cjs` by
 * `npm run build:host` (vite.host.config.ts). Electron's main process
 * requires it from the packaged app; the VS Code extension carries a copy
 * (extensions/vscode/scripts/bundle-app.mjs). One implementation, two hosts —
 * the AI host itself and the ACP client that borrows CodeBuddy or OpenCode.
 */
export { AiHost, secretKey } from "./core";
export type { HostEnv, HostEvent, ImportResult, PickedFile, SecretStore } from "./core";
export { AcpHost } from "../acpHost";
export type {
  AcpChoice,
  AcpChoiceStore,
  AcpEngine,
  AcpHostEnv,
  AcpProjectInfo,
  AcpSessionInfo,
  AcpSessionsInfo,
} from "../acpHost";
export type { AskText } from "./vaultAsk";
export type { Connection } from "./connection";
