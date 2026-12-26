// Words that did not get through on Home, then went from the chat: Home no longer offers them, so they cannot be said twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));

test("Home empties its box once its words have arrived from the chat", async () => {
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts";
      import { createSampleProvider } from "../provider/sample.ts";
      import { sample } from "./sample.ts";
      const base = createSampleProvider(sample);
      let lost = true;
      const chat = { project: { id: "c", n: "Chat" }, thread: { id: "calls", n: "Chat", who: [] }, messages: [] };
      const data = {
        get: async (q, i) => q === "phone.thread" ? chat : q === "phone.accounts" ? { count: 1 } : q === "phone.assistant" ? { agentId: "a" } : base.get(q, i),
        watch: (q, i, on) => q === "phone.thread" ? () => {} : base.watch(q, i, on),
        stream: (n, i, on) => base.stream(n, i, on),
        act: async (n) => {
          if (n === "phone.chatMain") return { threadId: "calls" };
          if ((n === "phone.say" || n === "phone.homeSay") && lost) throw new Error("no answer");
          if (n === "phone.homeSay") return { sent: true, reason: "", agentId: "a", name: "Mira", threadId: "calls" };
          return { ok: true };
        },
      };
      const ctx = { view: "home", theme: "light", data, now: () => 1000, later: () => () => {}, onAction() {}, onOpen() {} };
      const s = mount(document.getElementById("host"), ctx);
      window.go = (view, id) => s.update({ view, id });
      window.line = () => { lost = false; };`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  const css = fs.readFileSync(path.join(here, "../tokens.css"), "utf8") + fs.readFileSync(path.join(here, "phone.css"), "utf8");
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await p.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0}${css}</style><div id="host" style="width:390px;height:844px"></div>`);
    await p.addScriptTag({ content: r.outputFiles[0]!.text });
    const box = p.locator("[data-in=draft]");
    const send = p.locator("[data-a=send]");
    await box.fill("Call them");
    await send.click();
    await p.getByRole("status").first().waitFor({ timeout: 5000 });
    assert.equal(await box.inputValue(), "Call them");
    await p.evaluate(`window.line(); window.go("thread", "c:calls")`);
    await p.locator(".thr").waitFor({ timeout: 5000 });
    await box.fill("Call them");
    await send.click();
    await p.evaluate(`window.go("home")`);
    await p.locator(".hm").waitFor({ timeout: 5000 });
    assert.equal(await box.inputValue(), "");
  } finally {
    await browser.close();
  }
});
