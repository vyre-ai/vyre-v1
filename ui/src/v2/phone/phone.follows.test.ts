// Back from Files the phone chat was never taken down: the line with its folder notes is read again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | null = null;
after(() => browser?.close());

test("going back in the browser takes a removed note off the line", async () => {
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      globalThis.notes = { folder: null, files: [{ fileId: "fil_1", name: "CLAUDE.md", folderName: "Clients" }, { fileId: "fil_2", name: "AGENTS.md", folderName: "Sales" }] };
      const thread = { id: "t1", n: "Price list", who: [], st: "idle", line: "", at: "", asks: [] };
      const answers = { "session.me": { id: "per_1", name: "Ana" }, "session.principals": [] };
      const data = {
        get: async (q) => q === "phone.thread" ? { project: { id: "c", n: "c" }, thread, messages: [] } : q === "phone.folder_notes" ? globalThis.notes : answers[q] ?? null,
        watch: () => () => {},
        act: async () => null,
      };
      mount(document.getElementById("host"), { view: "thread", id: "c:t1", theme: "light", data, now: () => 0, later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen() {} });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  browser ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await browser.newPage();
  await p.setContent(`<!doctype html><meta charset="utf-8"><div id="host" style="width:390px;height:844px"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  const line = p.locator(".cm-follows");
  await line.getByText("AGENTS.md in Sales").waitFor({ timeout: 5000 });
  await p.evaluate(() => {
    const g = globalThis as unknown as { notes: { folder: null; files: unknown[] }; dispatchEvent(e: unknown): void; PopStateEvent: new (n: string) => unknown };
    g.notes = { folder: null, files: g.notes.files.slice(0, 1) };
    g.dispatchEvent(new g.PopStateEvent("popstate"));
  });
  await line.getByText("AGENTS.md in Sales").waitFor({ state: "detached", timeout: 5000 });
  assert.equal(await line.innerText(), "Follows CLAUDE.md in Clients");
});
