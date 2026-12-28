// The list of a project's chats has no message box. A new chat that cannot start there still says why, on the screen.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | null = null;
after(() => browser?.close());

/** The phone on one project's list of chats, pressed on the plus. Returns the line the screen then shows, and what it asked for. */
async function press(record: { name: string; lead?: string }): Promise<{ said: string; asked: [string, string?][] }> {
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      const record = ${JSON.stringify(record)};
      globalThis.asked = [];
      const data = {
        get: async (q, i) => (globalThis.asked.push([q, i?.id]), q) === "phone.record" ? record : q === "phone.projectThreads" ? { project: { id: "prj_1", n: record.name }, threads: [] } : null,
        watch: () => () => {},
        act: async () => { throw new Error("refused"); },
      };
      mount(document.getElementById("host"), { view: "threads", id: "prj_1", theme: "light", data, now: () => 0, later: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, onAction() {}, onOpen() {} });`,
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
  await p.locator("[data-a=newthread]").click();
  const line = p.getByRole("status");
  await line.waitFor({ state: "visible", timeout: 5000 });
  const said = await line.innerText();
  const asked = await p.evaluate(() => (globalThis as unknown as { asked: [string, string?][] }).asked);
  await p.close();
  return { said, asked };
}

test("a project no agent leads says so on the list of chats", async () => {
  assert.equal((await press({ name: "Reminders" })).said, "No agent leads this project yet. Pick one on a computer.");
});

test("a new chat that is refused says so on the list of chats", async () => {
  assert.equal((await press({ name: "Reminders", lead: "agt_zed" })).said, "A new chat could not be started. Try again.");
});

test("a project opened by its own id is never asked for as a goal", async () => {
  const { asked } = await press({ name: "Reminders" });
  assert.ok(asked.some(([q]) => q === "phone.projectThreads"), JSON.stringify(asked));
  assert.deepEqual(asked.filter(([q]) => q === "phone.goal"), []);
});
