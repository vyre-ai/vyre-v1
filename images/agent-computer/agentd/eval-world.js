// @ts-check
// A script run in a page without a way out (C). The plain `eval` capability runs the expression in an isolated world: its own copy of the page's JavaScript objects over the same DOM, with
// the network and navigation surfaces taken away, and, as a second wall that does not depend on the first being complete, every request the page tries to make is blocked at the browser
// for as long as the script runs. The other capability (eval with network) uses runMain, is held for a person unless a rule covers it, and is the only way a script reaches the network.
//
// What an isolated world cannot stop, said plainly: a click on a link or button the script presses with `el.click()` still goes to the page's own handlers, which run in the page's world
// (the block on requests stops what they send for those few moments; it does not stop what they change inside the page); a frame already on the page can still be sent a message through
// `window.frames[n]`, which a page cannot be made to hide. Those are judged by the press classifier (judge.js), not here.
//
// Shared by the person's Chrome and the server-side browser: agentd holds a byte-identical copy, kept equal by a test. `send` is a DevTools protocol sender: (method, params) => Promise.

/** The wall inside the isolated world. Everything here throws a plain sentence; nothing is silent. */
export const PREAMBLE = `(() => {
  if (globalThis.__vyreSealed) return;
  const say = (what) => { const e = new Error(what + " is not available in a plain script: it has no network and cannot navigate. A script that needs it is the capability that a person approves."); e.name = "Blocked"; return e; };
  const deny = (what) => function () { throw say(what); };
  const lock = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, configurable: false, writable: false, enumerable: false }); } catch (e) {} }; // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  const lockSet = (proto, k, what) => { try { const d = Object.getOwnPropertyDescriptor(proto, k); if (d && d.set) Object.defineProperty(proto, k, { get: d.get, set: function () { throw say(what + "." + k); }, configurable: false, enumerable: d.enumerable }); } catch (e) {} }; // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "WebTransport", "EventSource", "Worker", "SharedWorker", "importScripts", "open", "Image", "Audio", "BroadcastChannel", "RTCPeerConnection", "Notification"])
    if (k in globalThis) lock(globalThis, k, deny(k));
  if (globalThis.Navigator) {
    lock(Navigator.prototype, "sendBeacon", deny("navigator.sendBeacon"));
    try { Object.defineProperty(Navigator.prototype, "serviceWorker", { get() { throw say("navigator.serviceWorker"); }, configurable: false }); } catch (e) {} // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  }
  if (globalThis.HTMLFormElement) {
    lock(HTMLFormElement.prototype, "submit", deny("form.submit"));
    lock(HTMLFormElement.prototype, "requestSubmit", deny("form.requestSubmit"));
  }
  const BAD = new Set(["script", "img", "iframe", "frame", "link", "video", "audio", "source", "embed", "object", "track", "style", "base", "meta", "portal", "picture"]);
  const wrap = (proto, k, fn) => { try { const orig = proto[k]; lock(proto, k, function (...a) { return fn.call(this, orig, a); }); } catch (e) {} }; // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  wrap(Document.prototype, "createElement", function (orig, a) { if (BAD.has(String(a[0]).toLowerCase())) throw say("creating a " + a[0] + " element"); return orig.apply(this, a); });
  wrap(Document.prototype, "createElementNS", function (orig, a) { if (BAD.has(String(a[1]).toLowerCase().replace(/^.*:/, ""))) throw say("creating a " + a[1] + " element"); return orig.apply(this, a); });
  for (const k of ["write", "writeln", "open"]) wrap(Document.prototype, k, function () { throw say("document." + k); });
  wrap(Range.prototype, "createContextualFragment", function () { throw say("createContextualFragment"); });
  const MARKUP = /<\\s*(script|img|iframe|frame|link|video|audio|source|embed|object|track|style|base|meta|portal|picture|svg|form|input|image)\\b/i;
  for (const k of ["innerHTML", "outerHTML"]) {
    const d = Object.getOwnPropertyDescriptor(Element.prototype, k);
    if (d && d.set) Object.defineProperty(Element.prototype, k, { get: d.get, set(v) { if (MARKUP.test(String(v))) throw say("markup that loads something"); return d.set.call(this, v); }, configurable: false });
  }
  wrap(Element.prototype, "insertAdjacentHTML", function (orig, a) { if (MARKUP.test(String(a[1]))) throw say("markup that loads something"); return orig.apply(this, a); });
  for (const k of ["setHTMLUnsafe", "setHTML"]) if (Element.prototype[k]) wrap(Element.prototype, k, function () { throw say("element." + k); });
  const URLISH = new Set(["src", "srcset", "href", "data", "poster", "ping", "action", "formaction", "background", "xlink:href"]);
  wrap(Element.prototype, "setAttribute", function (orig, a) { if (URLISH.has(String(a[0]).toLowerCase()) && !/^(a|area)$/i.test(this.tagName)) throw say("setting " + a[0]); return orig.apply(this, a); });
  wrap(Element.prototype, "setAttributeNS", function (orig, a) { if (URLISH.has(String(a[1]).toLowerCase().replace(/^.*:/, ""))) throw say("setting " + a[1]); return orig.apply(this, a); });
  for (const [C, ks] of [["HTMLImageElement", ["src", "srcset"]], ["HTMLScriptElement", ["src", "text"]], ["HTMLIFrameElement", ["src", "srcdoc"]], ["HTMLEmbedElement", ["src"]], ["HTMLObjectElement", ["data"]],
    ["HTMLMediaElement", ["src"]], ["HTMLVideoElement", ["poster"]], ["HTMLSourceElement", ["src", "srcset"]], ["HTMLTrackElement", ["src"]], ["HTMLLinkElement", ["href"]], ["HTMLInputElement", ["src", "formAction"]],
    ["HTMLButtonElement", ["formAction"]], ["HTMLFormElement", ["action"]]])
    if (globalThis[C]) for (const k of ks) lockSet(globalThis[C].prototype, k, C);
  if (globalThis.HTMLIFrameElement) { try { Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { get() { return null; }, configurable: false }); } catch (e) {} } // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  const post = globalThis.postMessage;
  lock(globalThis, "postMessage", function (m, t) { const o = typeof t === "object" && t ? t.targetOrigin : t; if (o !== globalThis.location.origin && o !== "/") throw say("postMessage to another origin"); return post.apply(globalThis, arguments); });
  try { Object.defineProperty(globalThis, "opener", { value: null, configurable: false, writable: false }); } catch (e) {} // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  // a navigation the script (or a click it makes) asks for is cancelled while the wall is up: location, links, form submits. The listener ends itself, so a dropped connection cannot leave the page stuck.
  try { let down = false; globalThis.__vyreDown = () => { down = true; }; globalThis.navigation.addEventListener("navigate", (e) => { if (!down && e.cancelable) e.preventDefault(); }, { signal: AbortSignal.timeout(30000) }); } catch (e) {} // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  lock(globalThis, "__vyreSealed", true);
})()`;

/** How long a plain script may run, and what the browser is told to refuse meanwhile. */
const RUN_MS = 20_000;
/** Take the navigation listener down after one more turn of the page's own event loop (a message to itself, not a timer). */
const LOWER = `new Promise((done) => { const c = new MessageChannel(); c.port1.onmessage = () => { if (globalThis.__vyreDown) globalThis.__vyreDown(); done(); }; c.port2.postMessage(0); })`;

/**
 * Run an expression in an isolated world with the wall up and every request of the page blocked, and take the wall down after. Returns the protocol's own answer (`result`,
 * `exceptionDetails`), so each caller words its own error.
 * @param {(method: string, params?: object) => Promise<any>} send @param {string} expression
 */
export async function evalIsolated(send, expression) {
  const tree = await send("Page.getFrameTree", {});
  const frameId = tree && tree.frameTree && tree.frameTree.frame && tree.frameTree.frame.id;
  if (!frameId) throw new Error("the page has no frame to run a script in");
  /** @type {number | undefined} */
  let contextId;
  await send("Network.enable", {});
  await send("Network.setBlockedURLs", { urls: ["*"] });
  try {
    const world = await send("Page.createIsolatedWorld", { frameId, worldName: "vyre-plain-script", grantUniveralAccess: false });
    contextId = world.executionContextId;
    const sealed = await send("Runtime.evaluate", { expression: PREAMBLE, contextId, returnByValue: true });
    if (sealed.exceptionDetails) throw new Error("the script wall could not be put up");
    const answer = await send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: true, timeout: RUN_MS });
    // a navigation the script asked for (location, a click on a link or a submit button) is cancelled by the listener the wall put up, when the browser raises it; the wall comes down after
    return answer;
  } finally {
    // the wall comes down even when the script threw or the connection is going away; a failure to lower it must not hide the script's own answer
    await send("Network.setBlockedURLs", { urls: [] }).catch(() => undefined); // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
    // the listener is dropped one turn of the page's event loop later, so a navigation the script planned (a click on a submit button) is raised, and cancelled, before it is dropped
    if (contextId !== undefined) await send("Runtime.evaluate", { expression: LOWER, contextId, awaitPromise: true }).catch(() => undefined); // standard-ok: best effort by design, the wall and the judgement fail closed elsewhere
  }
}

/** The page's own world, nothing taken away: the capability that is held for a person. @param {(method: string, params?: object) => Promise<any>} send @param {string} expression */
export function runMain(send, expression) {
  return send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
}
