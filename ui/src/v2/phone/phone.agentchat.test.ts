// One chat per agent on a phone: the agent's name opens its threads, New thread starts one, a thread goes back to the chat.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | null = null;
after(() => browser?.close());

async function screen(view: "thread" | "threads", id: string): Promise<Page> {
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      globalThis.opened = []; globalThis.acted = [];
      const row = (id, n) => ({ id, n, who: ["agt_zed"], st: "working", line: "", at: "", asks: [] });
      const answers = {
        "session.me": { id: "per_1", name: "Ana" },
        "session.principals": [{ id: "agt_zed", name: "Zed" }],
        "phone.agentThreads": { project: { id: "c", n: "" }, agent: "agt_zed", main: "m1", threads: [row("t1", "Price list")] },
        "phone.threads": { project: { id: "c", n: "c" }, threads: [row("m1", "Zed"), row("t1", "Price list")] },
      };
      const data = {
        get: async (q, i) => q === "phone.thread" ? { project: { id: "c", n: "c" }, thread: row(i.id.split(":")[1], i.id === "c:m1" ? "Old words" : "Price list"), messages: [{ k: "m", id: "x1", by: "agt_zed", at: "09:00", t: "Hello" }] } : answers[q] ?? null,
        watch: () => () => {},
        act: async (q, i) => (globalThis.acted.push([q, i.agentId]), { threadId: "t9" }),
      };
      mount(document.getElementById("host"), { view: ${JSON.stringify(view)}, id: ${JSON.stringify(id)}, theme: "light", data, now: () => 0, later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen(t) { globalThis.opened.push([t.kind, t.id]); } });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  const css = fs.readFileSync(path.join(here, "../tokens.css"), "utf8") + fs.readFileSync(path.join(here, "phone.css"), "utf8");
  browser ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0}${css}</style><div id="host" style="width:390px;height:844px"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  return p;
}
const seen = (p: Page, key: "opened" | "acted"): Promise<string[][]> => p.evaluate((k) => (globalThis as unknown as Record<string, string[][]>)[k]!, key);

test("in an agent's chat its name is the title, and pressing it opens that agent's threads", async () => {
  const p = await screen("thread", "c:m1");
  const name = p.locator(".at-top [data-a=room]");
  await name.waitFor({ timeout: 5000 });
  assert.equal((await name.innerText()).trim(), "Zed");
  await name.click();
  assert.deepEqual(await seen(p, "opened"), [["project", "agt_zed"]]);
  await p.close();
});

test("a thread says whose it is, and pressing that goes back to the chat", async () => {
  const p = await screen("thread", "c:t1");
  const up = p.getByTitle("Back to Zed");
  await up.waitFor({ timeout: 5000 });
  assert.match(await up.innerText(), /Zed[\s\S]*Price list/);
  await up.click();
  assert.deepEqual(await seen(p, "opened"), [["thread", "c:m1"]]);
  await p.close();
});

test("an agent's threads are listed under its name, and New thread starts one with that agent", async () => {
  const p = await screen("threads", "agt_zed");
  await p.locator("[data-a=thread][data-id='c:t1']").waitFor({ timeout: 5000 });
  assert.equal((await p.locator(".at-top .cap-t").innerText()).trim(), "Zed");
  assert.equal(await p.locator(".cm-dock").count(), 0);
  await p.locator("[data-a=newthread]").click();
  await p.waitForFunction(() => (globalThis as unknown as { opened: unknown[] }).opened.length > 0);
  assert.deepEqual(await seen(p, "acted"), [["phone.agentChat", "agt_zed"]]);
  assert.deepEqual(await seen(p, "opened"), [["thread", "c:t9"]]);
  await p.close();
});

test("pressing an agent's face or name on its message opens who it is", async () => {
  const p = await screen("thread", "c:m1");
  await p.locator(".ms [data-a=whois]").click();
  assert.deepEqual(await seen(p, "opened"), [["team", "agt_zed"]]);
  await p.close();
});
