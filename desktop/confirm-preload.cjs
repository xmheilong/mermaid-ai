/**
 * The question window's only way to the shell (desktop/ai.cjs, askInWindow):
 * read the question, give one answer, ask for the height it needs. Nothing
 * else, and this window is not the app's page, so the page cannot reach it.
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mermaidAiConfirm", {
  text: () => ipcRenderer.invoke("mermaid-ai:confirm-text"),
  /** @param {boolean} allowed */
  answer: (allowed) => ipcRenderer.send("mermaid-ai:confirm-answer", allowed === true),
  /** @param {number} height */
  fit: (height) => ipcRenderer.send("mermaid-ai:confirm-fit", Number(height) || 0),
});
