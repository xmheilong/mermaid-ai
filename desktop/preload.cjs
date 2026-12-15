/**
 * Bridge between the sandboxed renderer and the main process.
 *
 * The renderer previously received an opened file as a URL query string
 * (`?code=…`), which broke on large diagrams and threw away the file's path,
 * so open-edit-save could never write back to the original. This exposes a
 * narrow, explicit API instead: read the file we were launched with, and
 * write back to a known path.
 *
 * Only the calls below cross the boundary — `contextIsolation` and `sandbox`
 * stay on.
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mermaidAi", {
  /** File passed on the command line, if any. Resolves once, at startup. */
  openedFile: () => ipcRenderer.invoke("mermaid-ai:opened-file"),

  /**
   * A second instance handed us a file, or the user used the app menu.
   * @param {(file: { path: string, content: string }) => void} callback
   */
  onOpenFile: (callback) => {
    ipcRenderer.on("mermaid-ai:open-file", (_event, file) => callback(file));
  },

  /**
   * Native open dialog. Returns `{ path, content }`, or null if cancelled.
   * `mode` picks the filter list: "open" offers Mermaid, "import" the
   * foreign formats.
   * @param {"open" | "import"} [mode]
   */
  showOpen: (mode) => ipcRenderer.invoke("mermaid-ai:show-open", { mode }),

  /**
   * Native save dialog. Returns the chosen path, or null if cancelled.
   * @param {string} defaultPath
   * @param {string} content
   */
  showSave: (defaultPath, content) =>
    ipcRenderer.invoke("mermaid-ai:show-save", { defaultPath, content }),

  /**
   * Overwrite a path the user has already chosen.
   * @param {string} path
   * @param {string} content
   */
  writeFile: (path, content) => ipcRenderer.invoke("mermaid-ai:write-file", { path, content }),
  /**
   * Modification time of a path already opened, for noticing edits made
   * outside the app — an agent editing the same file the user has open.
   * @param {string} path
   */
  statFile: (path) => ipcRenderer.invoke("mermaid-ai:stat-file", { path }),

  /**
   * Re-read a path already opened. No dialog, and no new capability: the
   * path can only have come from an open or save the user went through.
   * @param {string} path
   */
  readFile: (path) => ipcRenderer.invoke("mermaid-ai:read-file", { path }),

  /**
   * Tell the shell which theme the app is showing, so the parts Chromium
   * draws itself match it. Fire-and-forget: nothing waits on the answer.
   * @param {"dark" | "light"} theme
   */
  setTheme: (theme) => ipcRenderer.send("mermaid-ai:set-theme", theme),

  /**
   * Download icons from links the user pasted. The shell does it because it
   * is not bound by CORS and can therefore take a vendor's `.zip`, which the
   * page cannot. Returns the icons it got and the links that gave nothing;
   * the renderer sanitises everything before it is stored or drawn.
   * @param {string[]} urls
   */
  fetchIcons: (urls) => ipcRenderer.invoke("mermaid-ai:fetch-icons", { urls }),

  /**
   * Download the pictures an imported drawing points at, so they go into the
   * diagram as data. Returns a data URL for each link that gave an image, and
   * the links that did not.
   * @param {string[]} urls
   */
  fetchImages: (urls) => ipcRenderer.invoke("mermaid-ai:fetch-images", { urls }),

  /**
   * Generate through the shell (desktop/ai.cjs): the page describes the
   * services it may call and sends conversations; the shell keeps the
   * secrets, makes the requests and streams the answers back. A secret goes
   * in through `setSecret` and never comes out — `secretFields` only says
   * which are set.
   */
  ai: {
    /** @param {unknown[]} list @param {string} locale */
    setConnections: (list, locale) =>
      ipcRenderer.invoke("mermaid-ai:ai-connections", list, locale),
    /** @param {string} id @param {string} field @param {string | null} value */
    setSecret: (id, field, value) =>
      ipcRenderer.invoke("mermaid-ai:ai-secret", { id, field, value }),
    /** @param {string} id */
    secretFields: (id) => ipcRenderer.invoke("mermaid-ai:ai-secret-fields", { id }),
    canKeepSecrets: () => ipcRenderer.invoke("mermaid-ai:ai-can-keep-secrets"),
    /** @param {string} id */
    probe: (id) => ipcRenderer.invoke("mermaid-ai:ai-probe", { id }),
    /** @param {string} requestId @param {string} id @param {string} model @param {unknown[]} messages */
    chat: (requestId, id, model, messages) =>
      ipcRenderer.invoke("mermaid-ai:ai-chat", { requestId, id, model, messages }),
    /** @param {string} requestId */
    cancel: (requestId) => ipcRenderer.send("mermaid-ai:ai-cancel", { requestId }),
    /** @param {string} id */
    signIn: (id) => ipcRenderer.invoke("mermaid-ai:ai-sign-in", { id }),
    /** @param {string} id */
    cancelSignIn: (id) => ipcRenderer.send("mermaid-ai:ai-cancel-sign-in", { id }),
    /** @param {string} id */
    signOut: (id) => ipcRenderer.invoke("mermaid-ai:ai-sign-out", { id }),
    /** @param {string} id */
    authStatus: (id) => ipcRenderer.invoke("mermaid-ai:ai-auth-status", { id }),
    /** @param {string} id @param {string} field */
    importSecretFile: (id, field) =>
      ipcRenderer.invoke("mermaid-ai:ai-import-secret", { id, field }),
    /** @param {string} id @param {string} field */
    authorizeVaultSecret: (id, field) =>
      ipcRenderer.invoke("mermaid-ai:ai-authorize-vault", { id, field }),
    /** @param {string} id */
    vaultAuthorized: (id) => ipcRenderer.invoke("mermaid-ai:ai-vault-authorized", { id }),
    /** @param {"codebuddy" | "opencode"} [engine] */
    acpStatus: (engine) => ipcRenderer.invoke("mermaid-ai:ai-acp-status", { engine }),
    /** @param {"codebuddy" | "opencode"} [engine] @param {string} [document] */
    acpSessions: (engine, document) =>
      ipcRenderer.invoke("mermaid-ai:ai-acp-sessions", { engine, document }),
    /** @param {unknown} choice @param {"codebuddy" | "opencode"} [engine] @param {string} [document] */
    acpChoose: (choice, engine, document) =>
      ipcRenderer.invoke("mermaid-ai:ai-acp-choose", { engine, choice, document }),
    /** @param {string} requestId @param {unknown[]} messages @param {"codebuddy" | "opencode"} [engine] @param {string} [document] */
    acpChat: (requestId, messages, engine, document) =>
      ipcRenderer.invoke("mermaid-ai:ai-acp-chat", { engine, requestId, messages, document }),
    /** @param {string} requestId @param {"codebuddy" | "opencode"} [engine] */
    acpCancel: (requestId, engine) =>
      ipcRenderer.send("mermaid-ai:ai-acp-cancel", { engine, requestId }),
    /** @param {(event: unknown) => void} callback @returns {() => void} unsubscribe */
    onEvent: (callback) => {
      /** @param {Electron.IpcRendererEvent} _event @param {unknown} payload */
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("mermaid-ai:ai-event", listener);
      return () => ipcRenderer.removeListener("mermaid-ai:ai-event", listener);
    },
  },
});
