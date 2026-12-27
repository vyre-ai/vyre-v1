// A search result on the phone opens the chat at the message it found: it reads back to it, shows it, marks the words for a moment.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] }).catch(() => null);
after(() => browser?.close());

test("picking a found chat shows the found message and marks its words, also one far back", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const said = (id, t) => ({ k: "m", id, by: "agt_mira", at: "", t });
      const many = (p, n) => Array.from({ length: n }, (_, i) => said(p + i, "Line " + p + i + " of the plan, long enough to take its own row."));
      const data = createSampleProvider({ ...sample, "session.me": () => ({ id: "usr_me" }),
        "phone.find": () => ({ groups: [{ n: "Chats", items: [{ t: "Plan", r: "Chat", open: { kind: "chat", id: "th1", at: "far", find: "clinic logo" } }] }] }),
        "phone.older": () => ({ messages: [...many("a", 20), said("far", "The clinic wants a new logo by Friday."), ...many("b", 20)], before: null }),
        "phone.thread": () => ({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Plan", who: ["agt_mira"], line: "", at: "", st: "active", q: "", asks: [], live: null, only: null }, messages: many("c", 30), older: 200 }) });
      window.__later = [];
      const s = mount(document.getElementById("host"), { view: "find", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { if (ms === 4000) { window.__later.push(fn); return () => {}; } const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => { if (o.kind === "chat") s.update({ view: "thread", id: "c:" + o.id }); } });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 700 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => console.log("PAGE", e.message));
  await p.setContent('<!doctype html><meta charset="utf-8"><style>#host{position:fixed;inset:0}.at{position:absolute;inset:0;overflow:auto}</style><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  await p.locator("input[data-in=find]").fill("clinic");
  await p.getByRole("button", { name: "PlanChat", exact: true }).click();
  await p.getByText("The clinic wants a new logo").waitFor();
  await p.waitForFunction("CSS.highlights.has('rm-spot')");
  const box = (await p.getByText("The clinic wants a new logo").boundingBox())!;
  assert.ok(box.y > 0 && box.y < 650, "on the screen: " + box.y);
  assert.deepEqual(await p.evaluate("Array.from(CSS.highlights.get('rm-spot')).map(String)"), ["clinic", "logo"]);
  await p.evaluate("window.__later.forEach((f) => f())");
  await p.waitForFunction("!CSS.highlights.has('rm-spot')");
  await p.getByText("The clinic wants a new logo").waitFor();
  await p.close();
});
