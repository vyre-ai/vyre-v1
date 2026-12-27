// An option an agent offers, pressed on the phone: it goes out as a press and the half-written words stay. What is sent from the box itself leaves the box.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
let browser: Browser | undefined;
after(() => browser?.close());

/** A chat whose last message offers two options. */
async function open(): Promise<Page> {
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const base = createSampleProvider(sample);
      const messages = [{ k: "m", id: "m1", by: "agt_mila", at: "", t: "It is ready.\\n\\n\u0060\u0060\u0060choices\\nSend it to the whole team\\nKeep it in the drafts\\n\u0060\u0060\u0060" }];
      const chat = () => ({ project: { id: "c", n: "Chat" }, thread: { id: "calls", n: "Chat", who: ["agt_mila"] }, messages: [...messages] });
      window.sent = [];
      const data = {
        get: async (q, i) => q === "phone.thread" ? chat() : base.get(q, i),
        watch: (q, i, on) => q === "phone.thread" ? () => {} : base.watch(q, i, on),
        stream: (n, i, on) => base.stream(n, i, on),
        act: async (n, i) => {
          if (n === "phone.say") { window.sent.push(i); messages.push({ k: "m", id: "p" + window.sent.length, by: "usr_me", at: "", t: i.text }); }
          return { ok: true };
        },
      };
      const ctx = { view: "thread", id: "c:calls", theme: "light", data, now: () => 1000, later: () => () => {}, onAction() {}, onOpen() {} };
      mount(document.getElementById("host"), ctx);`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  const css = fs.readFileSync(path.join(here, "../tokens.css"), "utf8") + fs.readFileSync(path.join(here, "phone.css"), "utf8");
  browser ??= await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(5000);
  await p.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0}${css}</style><div id="host" style="width:390px;height:844px"></div>`);
  await p.addScriptTag({ content: r.outputFiles[0]!.text });
  await p.locator("[data-act=pick-option]").first().waitFor();
  return p;
}
const sent = (p: Page): Promise<{ text: string; key: string }[]> => p.evaluate("window.sent");

test("a pressed option is sent as a press, and what is half-written stays in the box", async () => {
  const p = await open();
  await p.locator("[data-in=draft]").fill("By the way");
  await p.getByRole("button", { name: "Keep it in the drafts" }).click();
  await p.waitForFunction("window.sent.length === 1");
  const [one] = await sent(p);
  assert.equal(one!.text, "Keep it in the drafts");
  assert.match(one!.key, /^pick_/);
  assert.equal(await p.locator("[data-in=draft]").inputValue(), "By the way");
});

test("words sent from the box leave the box, so they cannot be sent twice, and are no press", async () => {
  for (const how of ["Enter", "Send"]) {
    const p = await open();
    const box = p.locator("[data-in=draft]");
    await box.fill("Keep it for now");
    if (how === "Enter") await box.press("Enter");
    else await p.locator("[data-a=send]").click();
    await p.waitForFunction("window.sent.length === 1");
    assert.doesNotMatch((await sent(p))[0]!.key, /^pick_/);
    assert.equal(await box.inputValue(), "", how);
  }
});
