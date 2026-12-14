/**
 * Shared configuration for the browser-driven e2e scripts.
 *
 * These started as things you ran by hand against `npm run dev` in Edge, so
 * both the URL and the browser were baked in. CI has neither: the runner has
 * no Edge, and it serves the *built* app with `vite preview` on :4173 rather
 * than the dev server — the production bundle is what users get, and the dev
 * server's injected refresh preamble sits awkwardly with the app's own
 * `script-src 'self'` CSP.
 *
 * Both stay overridable, and the defaults are the local ones, so
 * `npm run dev` + `npx tsx tests/e2e-*.mts` still works with no ceremony.
 */

/** Where the app is served. CI sets this to the `vite preview` port. */
const ORIGIN = process.env.MERMAID_MCP_CANVAS_URL ?? "http://localhost:5173";

/** The app's origin, for URLs built by hand. */
export const APP_ORIGIN = ORIGIN;

/**
 * The app in English.
 *
 * The interface now starts in Chinese; these suites ask for elements by their
 * English names, so every navigation names the catalogue it expects. A
 * language chosen from the toolbar is still persisted by the app itself —
 * `?lang` only sets the starting point.
 */
export const BASE = `${ORIGIN}/?lang=en`;

/**
 * Playwright browser channel. Undefined means the bundled Chromium, which is
 * what CI installs; locally `PLAYWRIGHT_CHANNEL=msedge` uses the installed
 * Edge and skips the download.
 */
export const CHANNEL = process.env.PLAYWRIGHT_CHANNEL ?? undefined;

/** `${APP_ORIGIN}/?lang=en&code=…` for a diagram loaded through a share link. */
export function codeUrl(code: string): string {
  const url = new URL(APP_ORIGIN);
  url.searchParams.set("lang", "en");
  url.searchParams.set("code", code);
  return url.toString();
}
