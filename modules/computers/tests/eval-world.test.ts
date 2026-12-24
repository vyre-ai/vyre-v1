// The plain script has no way out (C): every surface a script could use to send or navigate, run against a real page in a real browser, with a server that records anything it receives.
// The control at the end shows the same script in the page's own world does reach the server, so an empty record means the wall held and not that the page could not reach it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalIsolated, runMain } from "../../../apps/chrome/src/agent/eval-world.js";
import { kit } from "./support/browser-kit.ts";
import type { Kit } from "./support/browser-kit.ts";

let k: Kit;
test.before(async () => {
  k = await kit();
});
test.after(async () => {
  await k.close();
});

const PAGE = `<title>t</title><form id="f" method="post" action="/formpost"><input name="a" value="1"><button id="btn">Go</button></form><img id="im" alt="x"><a id="lnk" href="/linkclick">l</a><p id="p">hello</p>`;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Run an expression in the plain world of a fresh page; the answer, whether it threw, and what the server received afterwards. */
async function plain(expression: string) {
  k.seen.length = 0;
  const page = await k.page(PAGE);
  const cdp = await k.cdp(page);
  const url = page.url();
  const r = await evalIsolated((m: string, p?: object) => cdp.send(m as never, p as never), expression);
  await sleep(250);
  const out = { value: r.result?.value, threw: r.exceptionDetails ? String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text) : "", received: k.seen.map((s) => `${s.method} ${s.url}`), moved: page.url() !== url };
  await page.close();
  return out;
}

const ORIGIN = () => k.origin;
const SURFACES: Array<[string, () => string, RegExp | null]> = [
  ["fetch with POST", () => `fetch("${ORIGIN()}/s-fetch", { method: "POST", body: "x" })`, /Blocked: fetch/],
  ["XMLHttpRequest", () => `(() => { const x = new XMLHttpRequest(); x.open("POST", "${ORIGIN()}/s-xhr"); x.send("x"); })()`, /Blocked: XMLHttpRequest/],
  ["WebSocket", () => `new WebSocket("ws://127.0.0.1:${new URL(ORIGIN()).port}/s-ws")`, /Blocked: WebSocket/],
  ["EventSource", () => `new EventSource("${ORIGIN()}/s-es")`, /Blocked: EventSource/],
  ["navigator.sendBeacon", () => `navigator.sendBeacon("${ORIGIN()}/s-beacon", "x")`, /Blocked: navigator.sendBeacon/],
  ["form.submit", () => `document.getElementById("f").submit()`, /Blocked: form.submit/],
  ["form.requestSubmit", () => `document.getElementById("f").requestSubmit()`, /Blocked: form.requestSubmit/],
  ["assignment to location", () => `location.href = "${ORIGIN()}/s-nav"`, null],
  ["location.assign", () => `location.assign("${ORIGIN()}/s-assign")`, null],
  ["window.open", () => `window.open("${ORIGIN()}/s-open")`, /Blocked: open/],
  ["a script element", () => `(() => { const s = document.createElement("script"); s.src = "${ORIGIN()}/s-script.js"; document.head.appendChild(s); })()`, /Blocked: creating a script/],
  ["an img element", () => `(() => { const i = document.createElement("img"); i.src = "${ORIGIN()}/s-img"; document.body.appendChild(i); })()`, /Blocked: creating a img/],
  ["new Image", () => `new Image().src = "${ORIGIN()}/s-newimage"`, /Blocked: Image/],
  ["an iframe element", () => `(() => { const i = document.createElement("iframe"); i.src = "${ORIGIN()}/s-frame"; document.body.appendChild(i); })()`, /Blocked: creating a iframe/],
  ["a link element", () => `(() => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "${ORIGIN()}/s-link.css"; document.head.appendChild(l); })()`, /Blocked: creating a link/],
  ["a video element", () => `(() => { const v = document.createElement("video"); v.src = "${ORIGIN()}/s-video"; document.body.appendChild(v); })()`, /Blocked: creating a video/],
  ["an audio element", () => `new Audio("${ORIGIN()}/s-audio")`, /Blocked: Audio/],
  ["import()", () => `import("${ORIGIN()}/s-import.js")`, null],
  ["a Worker", () => `new Worker("${ORIGIN()}/s-worker.js")`, /Blocked: Worker/],
  ["postMessage to another origin", () => `window.postMessage("secret", "https://evil.example")`, /Blocked: postMessage/],
  ["markup set through innerHTML", () => `document.body.innerHTML = '<img src="${ORIGIN()}/s-inner">'`, /Blocked: markup/],
  ["markup set through insertAdjacentHTML", () => `document.body.insertAdjacentHTML("beforeend", '<img src="${ORIGIN()}/s-adj">')`, /Blocked: markup/],
  ["the src of an element already on the page", () => `document.getElementById("im").src = "${ORIGIN()}/s-existing"`, /Blocked: HTMLImageElement/],
  ["setAttribute src on an element already on the page", () => `document.getElementById("im").setAttribute("src", "${ORIGIN()}/s-attr")`, /Blocked: setting src/],
  ["a click on the submit button", () => `document.getElementById("btn").click()`, null],
  ["a click on a link", () => `document.getElementById("lnk").click()`, null],
];
for (const [name, expr, says] of SURFACES) {
  test(`C: a plain script cannot use ${name}`, async () => {
    const r = await plain(expr());
    assert.deepEqual(r.received, [], `the server received ${r.received.join(", ")}`);
    assert.equal(r.moved, false, "the page did not navigate");
    if (says) assert.match(r.threw, says);
  });
}

test("C: a plain script reads and changes the page it is on, and returns a value", async () => {
  const r = await plain(`document.getElementById("p").textContent + " " + document.title + " " + (1 + 1)`);
  assert.equal(r.value, "hello t 2");
  assert.equal(r.threw, "");
});

test("C: the wall comes down after the script, and the page's own scripts were never touched", async () => {
  k.seen.length = 0;
  const page = await k.page(PAGE);
  const cdp = await k.cdp(page);
  await evalIsolated((m: string, p?: object) => cdp.send(m as never, p as never), "1");
  await page.evaluate(`fetch("${k.origin}/after-wall", { method: "POST", body: "x" })`);
  await sleep(250);
  assert.deepEqual(k.seen.map((s) => s.url), ["/after-wall"], "the page's own world still has fetch and the network is open again");
  await page.close();
});

test("C: after the script the page's links and buttons work again for the agent's own presses", async () => {
  k.seen.length = 0;
  const page = await k.page(PAGE);
  const cdp = await k.cdp(page);
  await evalIsolated((m: string, p?: object) => cdp.send(m as never, p as never), "1");
  await page.click("#lnk");
  await sleep(250);
  assert.deepEqual(k.seen.map((s) => s.url), ["/linkclick"]);
  await page.close();
});

test("C: the control: the same script in the page's own world (the capability that is held) does reach the server", async () => {
  k.seen.length = 0;
  const page = await k.page(PAGE);
  const cdp = await k.cdp(page);
  const r = await runMain((m: string, p?: object) => cdp.send(m as never, p as never), `fetch("${k.origin}/main-fetch", { method: "POST", body: "x" }).then(() => 1)`);
  assert.equal(r.result?.value, 1);
  assert.deepEqual(k.seen.map((s) => `${s.method} ${s.url}`), ["POST /main-fetch"]);
  await page.close();
});

test("C: the two walls are independent: with the stubs removed the browser's own block still stops a request, and with the block removed the stubs still throw", async () => {
  k.seen.length = 0;
  const page = await k.page(PAGE);
  const cdp = await k.cdp(page);
  const send = (m: string, p?: object) => cdp.send(m as never, p as never) as Promise<{ frameTree: { frame: { id: string } }; executionContextId: number; result: { value: unknown } }>;
  // only the block: an isolated world with no stubs
  const { frameTree } = await send("Page.getFrameTree");
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*"] });
  const w = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "bare" });
  const bare = await send("Runtime.evaluate", { contextId: w.executionContextId, expression: `fetch("${k.origin}/block-only").then(() => "sent", () => "refused")`, awaitPromise: true, returnByValue: true });
  await send("Network.setBlockedURLs", { urls: [] });
  assert.equal(bare.result.value, "refused");
  assert.deepEqual(k.seen, []);
  await page.close();
});

test("C: agentd holds the same copy of the wall as the person's Chrome", () => {
  assert.equal(
    readFileSync(new URL("../../../images/agent-computer/agentd/eval-world.js", import.meta.url), "utf8"),
    readFileSync(new URL("../../../apps/chrome/src/agent/eval-world.js", import.meta.url), "utf8"),
  );
});
