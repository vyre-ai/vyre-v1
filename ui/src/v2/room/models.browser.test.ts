// The model menu's search and keys in a real browser: the caret stays while the room redraws, and the arrows and Enter pick.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/morph.ts
// @reads /ui/src/v2/model-picker.ts
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

test("typing keeps the caret through a redraw, arrows walk the rows, Enter picks", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts"; import { createSampleData } from "./sample.ts"; import { createTestClock } from "../clock.ts"; import { keepModelsIn } from "../recent-models.ts";
        const kept = new Map(); keepModelsIn({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) });
        let runs = "openai/gpt-2";
        const sample = createSampleData(); const clock = createTestClock(); const get = sample.data.get.bind(sample.data);
        const models = Array.from({ length: 50 }, (_, i) => ({ id: "openai/gpt-" + (i + 1), name: "GPT " + (i + 1), provider: "openrouter" }));
        const data = { ...sample.data, get: (q, i) => (q === "room.brain" ? Promise.resolve({ models, accounts: [], model: runs, account: "" }) : get(q, i)), act: (a, i) => (a === "room.brain.set" ? ((runs = i.model), Promise.resolve({ ok: true })) : sample.data.act(a, i)) };
        mount(document.getElementById("root"), { view: "room", id: "calls", theme: "light", data, now: clock.now, later: clock.later, onAction() {}, onOpen() {} });`,
      resolveDir: here, loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022", outdir: "out", loader: { ".css": "empty" },
  });
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    const errors: string[] = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setContent('<div id="root" style="width:900px;height:700px"></div>');
    await p.addScriptTag({ content: r.outputFiles.find((f) => f.path.endsWith(".js"))!.text });
    const focused = (): Promise<string> => p.evaluate(`(() => { const a = document.activeElement; return a.id || a.textContent; })()`);
    await p.locator('.rm-comp [aria-label="Model"]').click();
    assert.equal(await focused(), "rm-find");
    await p.keyboard.type("gpt 4");
    await p.keyboard.press("ArrowLeft");
    await p.keyboard.press("ArrowLeft");
    // a narrower window makes the room draw itself again
    const before = await p.locator(".rm-comp").innerHTML();
    await p.evaluate(`document.getElementById("root").style.width = "420px"`);
    await p.waitForFunction((was) => document.querySelector(".rm-comp")!.innerHTML !== was, before);
    await p.keyboard.type("x");
    assert.equal(await p.locator("#rm-find").inputValue(), "gptx 4");
    await p.keyboard.press("Backspace");
    await p.keyboard.press("ArrowDown");
    assert.equal(await focused(), "GPT 49");
    await p.keyboard.press("ArrowDown");
    assert.equal(await focused(), "GPT 48");
    await p.keyboard.press("ArrowUp");
    await p.keyboard.press("ArrowUp");
    assert.equal(await focused(), "rm-find");
    await p.keyboard.press("Enter");
    assert.equal(await p.locator(".rm-pop").count(), 0);
    await p.locator('.rm-comp [aria-label="Model"]').click();
    assert.equal(await p.locator("#rm-find").inputValue(), "");
    assert.equal(await p.locator(".v2-model-picker button").first().textContent(), "GPT 49");
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    assert.equal(await p.locator(".rm-pop").count(), 0);
    await p.locator('.rm-comp [aria-label="Model"]').click();
    assert.equal(await p.locator(".v2-model-picker button").first().textContent(), "GPT 2");
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".rm-pop").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
