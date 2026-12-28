// The line on the phone's Home about a file an agent was asked about: the same sentence as on a computer.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] }).catch(() => null);
after(() => browser?.close());

test("the phone's Home says what your agent did to a file you asked about, and opens it", { skip: browser ? false : "no Chromium on this machine" }, async () => {
  const out = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { remember } from "../view/file-work.ts";
      import { sample } from "./sample.ts";
      const data = createSampleProvider({ ...sample, "shell.file_work": { state: "changed" } });
      window.__opened = [];
      remember("f_new", { agentId: "agt_mira", name: "Mira", title: "<b>Q4</b>.md", thread: "th_mira", seq: 4, n: 1, before: "", at: Date.now() - 1000 });
      mount(document.getElementById("host"), { view: "home", theme: "light", data, now: () => Date.now(), later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen: (o) => window.__opened.push(o) });`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser",
    target: "es2022",
  });
  const p = await browser!.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(5000);
  await p.setContent('<!doctype html><meta charset="utf-8"><div id="host"></div>');
  await p.addScriptTag({ content: out.outputFiles[0]!.text });
  const line = p.locator('.hm [data-a="file-line"]');
  await line.waitFor();
  assert.equal(await line.innerText(), "Mira changed <b>Q4</b>.md");
  await line.click();
  assert.deepEqual(await p.evaluate("window.__opened"), [{ kind: "file", id: "f_new" }]);
  await p.close();
});
