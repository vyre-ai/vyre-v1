// A question with more choices than the phone is high: the choices scroll, Answer stays in reach, and picking one does not jump back to the top. Real app, live maps, a fake client, a real browser.
// @reads /ui/src/v2/phone/phone.css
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
after(async () => {
  await browser?.close();
});

const LONG = "A line of explanation long enough to wrap onto a second line on a small phone screen.";
const task = {
  id: "t1", kind: "answer", title: "Which of these should go first?", threadId: "th_1", actions: [{ key: "answer" }, { key: "dismiss" }],
  blocks: [{ type: "question", data: { mode: "single", options: Array.from({ length: 8 }, (_, n) => ({ key: `k${n}`, label: `Choice ${n + 1}`, detail: LONG })) } }],
};

test("eight long choices on a small phone: all can be reached, and Answer can be pressed", async () => {
  const r = await build({
    stdin: { contents: `import { mount } from "./index.ts"; import { maps } from "./live.ts"; import { createLiveProvider } from "../provider/index.ts"; import { createTestClock } from "../clock.ts"; (globalThis as unknown as { __X: unknown }).__X = { mount, maps, createLiveProvider, createTestClock };`, resolveDir: here, loader: "ts" },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  browser ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await browser.newPage({ viewport: { width: 375, height: 667 } });
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${fs.readFileSync(path.join(here, "phone.css"), "utf8")} body{margin:0} button{border:0;background:none;text-align:left}</style></head><body><div id="host" style="position:relative;width:375px;height:667px;overflow:hidden"></div></body></html>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.evaluate((t) => {
    type X = { mount(el: HTMLElement, c: object): void; maps: object; createLiveProvider(c: object, m: object, k: object): object; createTestClock(): object };
    const x = (globalThis as unknown as { __X: X }).__X;
    const call = async (cap: string): Promise<unknown> => {
      if (cap === "tasks.needs_you") return { items: [{ task: t }], total: 1 };
      throw new Error("no such capability: " + cap);
    };
    x.mount(document.getElementById("host")!, { view: "ask", theme: "light", data: x.createLiveProvider({ call }, x.maps, x.createTestClock()), onAction() {}, onOpen() {}, now: () => 0, later: () => () => undefined });
  }, task);
  await p.waitForSelector(".ck");
  const onTop = (sel: string): Promise<boolean> =>
    p.evaluate((s) => {
      const all = document.querySelectorAll(s), e = all[all.length - 1]!, b = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
    }, sel);
  assert.equal(await onTop(".ak-go"), true, "nothing lies over Answer");
  await p.mouse.move(180, 300);
  await p.mouse.wheel(0, 3000);
  await p.waitForFunction(() => (document.querySelector(".ak-body")?.scrollTop ?? 0) > 0, null, { timeout: 5000 });
  assert.equal(await onTop(".ck"), true, "the last choice can be reached");
  await p.locator(".ck").last().click();
  await p.waitForSelector(".ck.on");
  assert.ok(await p.evaluate(() => document.querySelector(".ak-body")!.scrollTop > 0), "picking it does not jump back to the top");
  assert.equal(await onTop(".ak-go"), true);
  await p.close();
});
