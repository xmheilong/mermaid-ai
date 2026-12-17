/**
 * Mermaid-AI desktop shell: a thin Electron window around the static build.
 *
 * Everything still runs locally in the renderer — no backend. The shell
 * reaches the network in three places, each only because the user asked:
 * `mermaid-ai:fetch-icons`, for a link they pasted (see the notes there);
 * `mermaid-ai:fetch-images`, for the pictures in a drawing they imported; and
 * the Generate engines in ./ai.cjs, for a service they configured.
 */
const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { unzipSync } = require("fflate");
const { registerAiIpc, disposeAiIpc } = require("./ai.cjs");

/**
 * .mmd file passed on the command line (double-click / "open with").
 * @param {string[]} argv
 * @returns {string | undefined}
 */
function fileArg(argv) {
  // `.xml` is deliberately not here: the installer associates `.mmd`, and
  // picking up any stray XML on the command line would be a surprise. A
  // draw.io file named `.xml` can still be opened from the dialog.
  const openable =
    /\.(mmd|mermaid|drawio|vsdx|dot|gv|sql|ddl|excalidraw|puml|plantuml|iuml|wsd)$/i;
  return argv.find((a) => openable.test(a) && fs.existsSync(a));
}

/**
 * File the app was launched with, handed to the renderer over IPC once it
 * asks. Passing it through the URL — as this used to — broke on large
 * diagrams and lost the path, so saving could never write back to it.
 * @type {string | undefined}
 */
let pendingFile;

/**
 * The file the page is editing, for the ACP engines: its folder is the
 * default project of a new conversation, and its path names the stored
 * conversation choice. Updated whenever the person opens or saves a file.
 * @type {string | undefined}
 */
let currentFile;

const FILTERS = [
  { name: "Mermaid diagram", extensions: ["mmd", "mermaid"] },
  { name: "All files", extensions: ["*"] },
];

const IMPORTABLE = [
  "drawio",
  "xml",
  "vsdx",
  "lucid",
  "dot",
  "gv",
  "sql",
  "ddl",
  "excalidraw",
  "puml",
  "plantuml",
  "iuml",
  "wsd",
];

/**
 * What **Import** offers. Open shows `FILTERS` instead: opening a file means
 * editing it and saving it back, and none of these is ever written back — the
 * renderer converts it and unbinds it from its source, so Save always writes
 * Mermaid.
 */
const IMPORT_FILTERS = [
  { name: "Any importable drawing", extensions: IMPORTABLE },
  { name: "draw.io diagram", extensions: ["drawio", "xml"] },
  { name: "Visio drawing", extensions: ["vsdx"] },
  { name: "Lucidchart drawing", extensions: ["lucid"] },
  { name: "Graphviz DOT", extensions: ["dot", "gv"] },
  { name: "SQL schema", extensions: ["sql", "ddl"] },
  { name: "PlantUML sequence", extensions: ["puml", "plantuml", "iuml", "wsd"] },
  { name: "Excalidraw scene", extensions: ["excalidraw"] },
  { name: "All files", extensions: ["*"] },
];

/**
 * The shell's own words for the one question it asks when the page refuses
 * to unload. The page's `beforeunload` only cancels silently in Electron;
 * this dialog is what turns that into a choice the person can answer.
 * @param {string} locale
 */
function unsavedCloseText(locale) {
  const language = String(locale || "en")
    .toLowerCase()
    .split(/[-_]/)[0];
  const texts =
    /** @type {Record<string, { title: string; message: string; detail: string; discard: string; stay: string }>} */ ({
      ar: {
        title: "تغييرات غير محفوظة",
        message: "هناك تغييرات غير محفوظة.",
        detail: "إذا أغلقت الآن، ستفقد هذه التغييرات.",
        discard: "إغلاق دون حفظ",
        stay: "إلغاء",
      },
      de: {
        title: "Ungesicherte Änderungen",
        message: "Es gibt ungesicherte Änderungen.",
        detail: "Wenn Sie jetzt schließen, gehen diese Änderungen verloren.",
        discard: "Ohne Speichern schließen",
        stay: "Abbrechen",
      },
      en: {
        title: "Unsaved changes",
        message: "There are unsaved changes.",
        detail: "If you close now, they will be lost.",
        discard: "Close without saving",
        stay: "Cancel",
      },
      es: {
        title: "Cambios sin guardar",
        message: "Hay cambios sin guardar.",
        detail: "Si cierras ahora, se perderán.",
        discard: "Cerrar sin guardar",
        stay: "Cancelar",
      },
      it: {
        title: "Modifiche non salvate",
        message: "Ci sono modifiche non salvate.",
        detail: "Se chiudi ora, andranno perse.",
        discard: "Chiudi senza salvare",
        stay: "Annulla",
      },
      ja: {
        title: "未保存の変更",
        message: "未保存の変更があります。",
        detail: "今閉じると、これらの変更は失われます。",
        discard: "保存せずに閉じる",
        stay: "キャンセル",
      },
      zh: {
        title: "未保存的更改",
        message: "有未保存的更改。",
        detail: "现在关闭，这些更改将会丢失。",
        discard: "不保存并关闭",
        stay: "取消",
      },
    });
  return texts[language] ?? texts.en;
}

/**
 * Put the `beforeunload` question to the person in a native dialog.
 * @param {import("electron").BrowserWindow} win
 * @returns {boolean} true to let the window close
 */
function allowUnsavedClose(win) {
  const text = unsavedCloseText(app.getLocale());
  const choice = dialog.showMessageBoxSync(win, {
    type: "warning",
    buttons: [text.discard, text.stay],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: text.title,
    message: text.message,
    detail: text.detail,
  });
  return choice === 0;
}

/** @param {string} [openFile] */
function createWindow(openFile) {
  if (openFile) pendingFile = openFile;

  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    // The layout now collapses the palette and side panel into drawers below
    // 900px, so the window no longer has to stay that wide to be usable.
    minWidth: 680,
    minHeight: 520,
    backgroundColor: "#12141a",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  // External links open in the default browser, not in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  // An unsaved document's `beforeunload` handler prevents the unload; on its
  // own Electron would cancel the close without showing anything, leaving
  // the window refusing to close. Ask here, and let the unload through only
  // when the person says to close without saving.
  win.webContents.on("will-prevent-unload", (event) => {
    if (allowUnsavedClose(win)) event.preventDefault();
  });

  void win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  return win;
}

/**
 * Read a file for the renderer; a failure surfaces as a rejected invoke.
 * @param {string} filePath
 */
async function readFile(filePath) {
  const buffer = await fsp.readFile(filePath);
  // A Visio drawing is a zip, and decoding one as UTF-8 destroys it. Anything
  // that opens with the zip signature crosses to the renderer as base64
  // instead, and only the importers ever look at it.
  const zip =
    buffer.length > 3 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  if (zip) return { path: filePath, content: "", base64: buffer.toString("base64") };
  return { path: filePath, content: buffer.toString("utf8") };
}

/**
 * Downloading icons — the shell's one outward call, and the reason it exists
 * here rather than in the page.
 *
 * A browser cannot fetch a vendor's icon pack: the file is a `.zip`, and the
 * host does not permit cross-origin reads. The shell is under neither
 * restriction, so this is where "paste the link to the Azure pack" actually
 * works. That capability is worth fencing:
 *
 *  - https only, and never at the machine or the network it is running on. A
 *    renderer bug that reached this handler must not be able to use the shell
 *    as a probe for whatever is on the user's LAN.
 *  - What comes back is bytes, not trust. The renderer sanitises every SVG
 *    before it is stored or drawn, exactly as it does for a file from disk.
 *  - Sizes are capped at every step, because a zip is an invitation to send
 *    far more than was asked for.
 */
const MAX_DOWNLOAD_BYTES = 64_000_000;
const MAX_ICON_BYTES = 512_000;
const MAX_ICONS = 800;
const MAX_LINKS = 200;

/**
 * Whether a hostname points at this machine or the network it sits on.
 *
 * Not a complete defence — a name that resolves to a private address passes
 * this, and only the operating system knows for certain — but it refuses the
 * forms anyone would actually reach for.
 * @param {string} hostname
 */
function reachesLocalNetwork(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host.includes(":")) {
    // IPv6: loopback, link-local, and the unique-local block.
    return host === "::1" || host.startsWith("fe80:") || /^f[cd]/.test(host);
  }
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/**
 * Fetch a URL, refusing to hold more than the cap.
 *
 * Read in chunks rather than in one `arrayBuffer()`: a server that declares
 * no length, or lies about it, would otherwise decide how much memory this
 * process uses.
 *
 * Says who is asking. Wikimedia refuses a request with no agent of its own —
 * half the logos in imported drawings are on Wikimedia Commons — and a named
 * one is what its policy asks for.
 * @param {URL} url
 * @returns {Promise<Buffer | null>}
 */
async function download(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      "user-agent": `Mermaid-AI/${app.getVersion()} (+https://github.com/xmheilong/mermaid-ai)`,
    },
  });
  if (!res.ok || !res.body) return null;

  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) return null;

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_DOWNLOAD_BYTES) {
      // Stop the transfer rather than draining it politely.
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * A zip begins `PK`; a vendor's pack is one, a single icon is not.
 * @param {Buffer} buffer
 */
function looksZipped(buffer) {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

/**
 * Every SVG in a zip, keeping the folders it arrived in.
 *
 * The path is not decoration: the renderer reads the vendor off it, so
 * `Azure_Public_Service_Icons/Icons/networking/…` is filed under Azure and
 * not into one undifferentiated heap. It reduces the path to a name itself.
 * @param {Buffer} buffer
 */
function iconsFromZip(buffer) {
  let taken = 0;
  const files = unzipSync(buffer, {
    // Decided before decompression, so an entry that claims to be enormous
    // is never expanded.
    filter: (file) => {
      if (taken >= MAX_ICONS) return false;
      if (!file.name.toLowerCase().endsWith(".svg")) return false;
      if (file.originalSize > MAX_ICON_BYTES) return false;
      taken++;
      return true;
    },
  });
  return Object.entries(files).map(([name, bytes]) => ({
    name,
    svg: Buffer.from(bytes).toString("utf8"),
  }));
}

/**
 * Pictures an imported drawing points at, fetched once so the diagram can
 * carry them.
 *
 * draw.io lets a shape be any image on the web, and real drawings are full of
 * them — iconfinder, Wikimedia, a vendor's site. The page loads images from a
 * short list of hosts only, so on the canvas each was an empty box. Fetched
 * here, at import, they go into the file as data and are never fetched again:
 * the diagram opens offline, and opening it does not tell those hosts anyone
 * looked. The same fences as `fetch-icons`, and two of its own:
 *
 *  - only the types an `<img>` draws, told by the bytes and not the header —
 *    an HTML error page served as `image/png` is dropped;
 *  - a smaller cap per picture, since each one is written into the document.
 */
const MAX_IMAGE_BYTES = 2_000_000;
const MAX_IMAGES = 200;

/**
 * The picture's type, from its first bytes, or null for anything else.
 * @param {Buffer} b
 */
function imageType(b) {
  if (b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 6 && b.toString("latin1", 0, 4) === "GIF8") return "image/gif";
  if (
    b.length > 12 &&
    b.toString("latin1", 0, 4) === "RIFF" &&
    b.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  // SVG is text; drawn through `<img>` it cannot run anything.
  const head = b.toString("utf8", 0, Math.min(b.length, 2048));
  if (
    /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)
  ) {
    return "image/svg+xml";
  }
  return null;
}

function registerIpc() {
  // The renderer's theme is CSS, which reaches only what the page paints. The
  // widgets Chromium draws itself — the option list a <select> pops up, the
  // native dialogs, the scrollbars — follow the *app's* theme, and that
  // defaults to whatever Windows is set to. A dark Mermaid-AI on a light Windows
  // therefore opened a white option list. Told here, they match the app.
  ipcMain.on("mermaid-ai:set-theme", (_event, theme) => {
    nativeTheme.themeSource = theme === "light" ? "light" : "dark";
  });

  ipcMain.handle("mermaid-ai:opened-file", async () => {
    if (!pendingFile) return null;
    const filePath = pendingFile;
    pendingFile = undefined; // hand it over exactly once
    const payload = await readFile(filePath);
    currentFile = filePath;
    return payload;
  });

  ipcMain.handle("mermaid-ai:show-open", async (event, arg) => {
    // The sender's window can already be gone if the user closed it mid-call;
    // fall back to an app-modal dialog rather than crashing.
    const win = BrowserWindow.fromWebContents(event.sender);
    // Import offers the foreign formats; Open offers only what Save writes.
    const filters = arg && arg.mode === "import" ? IMPORT_FILTERS : FILTERS;
    /** @type {import("electron").OpenDialogOptions} */
    const options = { properties: ["openFile"], filters };
    const { canceled, filePaths } = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (canceled || filePaths.length === 0) return null;
    const file = filePaths[0];
    const payload = await readFile(file);
    currentFile = file;
    return payload;
  });

  ipcMain.handle("mermaid-ai:show-save", async (event, { defaultPath, content }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = { defaultPath, filters: FILTERS };
    const { canceled, filePath } = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (canceled || !filePath) return null;
    await fsp.writeFile(filePath, content, "utf8");
    currentFile = filePath;
    return filePath;
  });

  // Reading a file the renderer already holds a path for: no dialog, and no
  // new capability — the path can only have come from an open or save the
  // user went through.
  ipcMain.handle("mermaid-ai:stat-file", async (_event, { path: filePath }) => {
    try {
      const stat = await fsp.stat(filePath);
      return { mtimeMs: stat.mtimeMs };
    } catch {
      return null; // moved, deleted, or being written to
    }
  });

  ipcMain.handle("mermaid-ai:read-file", async (_event, { path: filePath }) => {
    try {
      return await fsp.readFile(filePath, "utf8");
    } catch {
      return null;
    }
  });

  ipcMain.handle("mermaid-ai:write-file", async (_event, { path: filePath, content }) => {
    await fsp.writeFile(filePath, content, "utf8");
  });

  // Icons from pasted links: one `.svg`, or a vendor's whole `.zip`. See the
  // notes above `MAX_DOWNLOAD_BYTES` for what this is allowed to reach.
  ipcMain.handle("mermaid-ai:fetch-icons", async (_event, { urls }) => {
    const icons = [];
    const failed = [];

    for (const link of (Array.isArray(urls) ? urls : []).slice(0, MAX_LINKS)) {
      try {
        const url = new URL(String(link));
        if (url.protocol !== "https:" || reachesLocalNetwork(url.hostname)) {
          failed.push(link);
          continue;
        }

        const body = await download(url);
        if (!body) {
          failed.push(link);
          continue;
        }

        const got = looksZipped(body)
          ? iconsFromZip(body)
          : [{ name: decodeURIComponent(url.pathname), svg: body.toString("utf8") }];
        if (got.length === 0) failed.push(link);
        else icons.push(...got);
      } catch {
        // Unreachable, malformed, not a zip after all: the renderer only
        // needs to know which links produced nothing.
        failed.push(link);
      }
      if (icons.length >= MAX_ICONS) break;
    }

    return { icons: icons.slice(0, MAX_ICONS), failed };
  });

  // Pictures in an imported drawing, as data URLs keyed by the link they came
  // from. See the notes above `MAX_IMAGE_BYTES`.
  ipcMain.handle("mermaid-ai:fetch-images", async (_event, { urls }) => {
    /** @type {Record<string, string>} */
    const images = {};
    /** @type {string[]} */
    const failed = [];
    const wanted = [...new Set(Array.isArray(urls) ? urls.map(String) : [])].slice(
      0,
      MAX_IMAGES,
    );
    await Promise.all(
      wanted.map(async (link) => {
        try {
          const url = new URL(link);
          if (url.protocol !== "https:" || reachesLocalNetwork(url.hostname)) {
            failed.push(link);
            return;
          }
          const body = await download(url);
          const type = body && body.length <= MAX_IMAGE_BYTES ? imageType(body) : null;
          if (!body || !type) {
            failed.push(link);
            return;
          }
          images[link] = `data:${type};base64,${body.toString("base64")}`;
        } catch {
          // Unreachable, refused, not a picture: the link stays as it was.
          failed.push(link);
        }
      }),
    );
    return { images, failed };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const file = fileArg(argv.slice(1));
    const [existing] = BrowserWindow.getAllWindows();
    if (existing) {
      // Reuse the running window rather than stacking another one up.
      if (existing.isMinimized()) existing.restore();
      existing.focus();
      if (file) {
        currentFile = file;
        void readFile(file).then((payload) =>
          existing.webContents.send("mermaid-ai:open-file", payload),
        );
      }
      return;
    }
    createWindow(file);
  });

  void app.whenReady().then(() => {
    registerIpc();
    const documents = app.getPath("documents");
    const fallbackFolder = fs.existsSync(documents) ? documents : app.getPath("home");
    registerAiIpc({
      folder: () => (currentFile ? path.dirname(currentFile) : fallbackFolder),
      document: () => currentFile ?? "untitled",
    });
    createWindow(fileArg(process.argv.slice(1)));
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  // A turn or sign-in still open must not leave a CLI behind: dispose aborts
  // them, and the ACP turn kills its process immediately for the quit.
  app.on("will-quit", () => {
    disposeAiIpc();
  });
}
