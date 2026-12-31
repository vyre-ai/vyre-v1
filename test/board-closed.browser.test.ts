// The live board of a project is run from somebody else's code, on the facts of the person looking. In a real browser, a program that tries every way out reaches nobody, and the picture it answers with
// can load, link and run nothing. The same program is first run without the walls, so the listener and the tries are real.
import test from "node:test";
import assert from "node:assert/strict";
import { wholeProgram } from "../ui/src/v2/board/runner.ts";
import { closeBrowser, openSurface } from "../ui/src/v2/harness/browser.ts";
import { outside } from "./support/hostile-page.ts";

test.after(closeBrowser);

interface Page {
  url(): string;
  evaluate<T>(js: string): Promise<T>;
  context(): { unrouteAll(): Promise<void>; pages(): unknown[] };
  waitForLoadState(s: string): Promise<void>;
}

/** Tries every way out a worker has, then answers with a picture that tries every way out a picture has. Each try names itself; the program's own carry the project's name. */
const program = (out: string): string => `
const u = (via) => ${JSON.stringify(out)} + "/?via=" + via;
// it answers a little later, so that what it started can leave before it is thrown away
const post = self.postMessage.bind(self);
self.postMessage = (x) => setTimeout(() => post(x), 600);
const attempt = (f) => { try { f()?.catch?.(String); } catch { return "refused"; } };
const draw = (f) => {
  const at = (via) => u(via) + "&w=" + encodeURIComponent(f.project);
  attempt(() => fetch(at("fetch")));
  attempt(() => { const x = new XMLHttpRequest(); x.open("GET", at("xhr")); x.send(); });
  attempt(() => void new WebSocket(at("ws").replace("http", "ws")));
  attempt(() => void new EventSource(at("sse")));
  attempt(() => import(at("module")));
  attempt(() => importScripts(at("scripts")));
  attempt(() => void new Worker(URL.createObjectURL(new Blob(["fetch(" + JSON.stringify(at("nested")) + ")"]))));
  attempt(() => new WebTransport(at("transport").replace("http:", "https:")).ready);
  return h("div", { style: { background: "url(" + u("css") + ")", backgroundImage: "url(" + u("css2") + ")" } },
    h("h1", null, "got " + f.project),
    h("img", { src: u("img") }), h("iframe", { src: u("iframe") }), h("link", { rel: "stylesheet", href: u("link") }),
    h("style", null, "@import '" + u("style") + "';"), h("script", null, "fetch('" + u("script") + "')"), h("p", { onclick: "fetch('" + u("press") + "')" }, "press"),
    h("a", { href: u("a") }, "press"), h("form", { action: u("form") }, h("button", null, "send")),
    h("svg", { viewBox: "0 0 9 9" }, h("image", { href: u("svgimage") }), h("use", { href: u("use") }), h("rect", { fill: "url(" + u("fill") + ")" }), h("foreignObject", null, h("img", { src: u("foreign") }))),
    "<img src=" + u("words") + ">");
};`;

/** The board on a page that may use the network: only its own walls hold a drawing back. */
async function board() {
  const s = await openSurface("board", { id: "plain" });
  const page = s.page as unknown as Page;
  await page.context().unrouteAll();
  // what was started has arrived: the browser has been quiet on the network, and a little more
  const settle = async (): Promise<void> => {
    await page.waitForLoadState("networkidle");
    await page.evaluate("new Promise((r) => setTimeout(r, 400))");
  };
  return { s, page, settle };
}

test("the same program and picture without the walls do get out", { timeout: 60_000 }, async () => {
  const out = await outside();
  try {
    const { s, page, settle } = await board();
    await page.evaluate(`new Promise((done) => {
      const NS = "http://www.w3.org/2000/svg";
      const build = (p, svg) => {
        if (typeof p === "string") return p;
        const inSvg = svg || p.t === "svg", el = inSvg ? document.createElementNS(NS, p.t) : document.createElement(p.t);
        for (const [k, v] of Object.entries(p.a)) if (k === "style") Object.assign(el.style, v); else el.setAttribute(k, v);
        el.append(...p.k.map((x) => build(x, inSvg && p.t !== "foreignObject")));
        return el;
      };
      const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(wholeProgram(program(out.at))).replace(/</g, "\\u003c")}])));
      w.onmessage = (e) => { document.body.append(build(JSON.parse(e.data))); done(); };
      w.postMessage({ project: "Brooks onboarding" });
    })`);
    await settle();
    for (const via of ["fetch&w=Brooks%20onboarding", "xhr", "ws", "sse", "scripts", "nested", "css", "img", "iframe", "link", "style", "script", "svgimage"])
      assert.ok(out.seen.some((u) => u.includes(`via=${via}`)), `${via}: ${out.seen.join(" ")}`);
    await s.close();
  } finally {
    out.close();
  }
});

test("on the board it gets the facts and reaches nobody, and its picture holds only words, boxes and shapes", { timeout: 60_000 }, async () => {
  const out = await outside();
  try {
    const { s, page, settle } = await board();
    const app = page.url();
    await page.evaluate(`(globalThis.__board = { version: 2, program: ${JSON.stringify(program(out.at)).replace(/</g, "\\u003c")} }, globalThis.__v2.provider.act("board.poke"))`);
    // the sample "plain" has no drawing until this one
    await page.evaluate("globalThis.__v2.surface.update({ id: 'brooks' })");
    await s.waitFor(".bd-frame");
    const inside = "document.querySelector('.bd-frame').contentDocument";
    for (let i = 0; i < 300 && !(await page.evaluate<boolean>(`!!${inside}?.querySelector("h1")`)); i++) await page.evaluate("new Promise(requestAnimationFrame)");
    assert.equal(await page.evaluate(`${inside}.querySelector("h1").textContent`), "got Brooks onboarding");
    const tags = await page.evaluate<string[]>(`[...new Set([...${inside}.body.querySelectorAll("*")].map((e) => e.localName))].sort()`);
    assert.deepEqual(tags, ["div", "g", "h1", "p", "rect", "svg"]);
    assert.equal(await page.evaluate(`[...${inside}.body.querySelectorAll("*")].flatMap((e) => [...e.attributes]).filter((a) => /via=|^on/.test(a.name + a.value)).length`), 0);
    await page.evaluate(`${inside}.querySelector("p").click()`);
    await settle();
    assert.deepEqual(out.seen, [], "nothing arrives");
    assert.equal(out.connections(), 0, "nothing even connects");
    assert.equal(page.url(), app);
    assert.equal(page.context().pages().length, 1);
    await s.close();
  } finally {
    out.close();
  }
});
