// @ts-check
// The live sockets a page may open through the relay: one list, read by the page's shim (wsshim.js), the worker's bridge (wsbridge.js ALLOWED) and the worker's page list (shell/live.js PAGE_STREAMS).
// Before this list each of the three kept its own copy, and a socket the app opened that none of them knew (the terminal screen, the browser view) went to the relay's web address as a plain WebSocket, got
// the shell page back, and sat on "Reconnecting" for ever (Larkin, 30 Nov 2026). Add a stream here and nowhere else; apps/app/tests/live-sockets.test.ts fails when the app opens a socket this list lacks.
//
// `path` is the pathname with no query; the query (a ticket, a token) is allowed after it. `pattern` is a pathname regular expression's source, for a path that carries an id.

/** @type {ReadonlyArray<{ name: string, path?: string, pattern?: string }>} */
export const STREAMS = Object.freeze([
  { name: "sync", path: "/sync/v1/ws" },
  { name: "glass", path: "/v1/streams/computers/glass" },
  { name: "terminal", pattern: "^/terminals/trm_[A-Za-z0-9]{3,80}/ws$" },
  { name: "browser", pattern: "^/browsers/[A-Za-z0-9][A-Za-z0-9_-]{2,79}/ws$" },
]);

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The pathname regular expressions' sources, as the page's shim takes them. */
export const PATHNAME_SOURCES = Object.freeze(
  STREAMS.map((s) => (s.pattern !== undefined ? s.pattern : `^${escape(String(s.path))}$`)),
);

/** The same streams as expressions over path and query, as the bridge checks them. */
export const PATH_AND_QUERY = Object.freeze(
  PATHNAME_SOURCES.map((src) => new RegExp(`${src.replace(/\$$/, "")}(\\?[^\\s\\0#]*)?$`)),
);
