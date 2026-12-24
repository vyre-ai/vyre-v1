// @ts-check
// The Vyre 2.0 side panel: panel.html stays the default; this page is opened with v2.html?project=<goal id>. It draws the surface from ui/src/v2/chrome (bundled into apps/chrome/v2/v2.bundle.js (outside src, which the extension tests scan for innerHTML) by
// scripts/chrome-v2-build.mjs; Chrome loads the files as they are) and reaches the Space only through the worker's allow-listed panel.call. Closing and the other controls go to the worker as before.
import { mountV2 } from "../../v2/v2.bundle.js";

const g = /** @type {any} */ (globalThis);
const params = new URLSearchParams(location.search);
const send = (/** @type {Record<string, unknown>} */ m) => new Promise((resolve) => g.chrome.runtime.sendMessage(m, resolve));
/** The extension page has no clock of its own to give the surface (a timer here would be a second clock). What the surface asks to do later, it does when the panel is shown or focused again: the side re-reads then. */
const later = (/** @type {number} */ _ms, /** @type {() => void} */ fn) => {
  const off = () => {
    g.removeEventListener("focus", on);
    document.removeEventListener("visibilitychange", on);
  };
  const on = () => {
    off();
    fn();
  };
  g.addEventListener("focus", on);
  document.addEventListener("visibilitychange", on);
  return off;
};
const host = /** @type {HTMLElement} */ (document.getElementById("v2"));
const dark = g.matchMedia && g.matchMedia("(prefers-color-scheme: dark)").matches;
const v2 = mountV2(host, {
  send,
  later,
  project: params.get("project") || "",
  theme: dark ? "dark" : "light",
  onAction: (a) => {
    if (a.type === "close") g.window.close();
  },
  onOpen: () => {},
});
/** The worker tells the panel when a hold appears or goes (held, held_gone) on the panel port; the page reads the cards again. The five second read stays as the fallback. */
try {
  const port = g.chrome.runtime.connect({ name: "vyre.panel" });
  port.onMessage.addListener((/** @type {any} */ m) => v2.push(m));
} catch { // standard-ok: no port to the worker (a plain page): the five second read stands in
}
