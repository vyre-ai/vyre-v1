// "@" as the very first character of an empty chat: the room redraws the box on that key, and the list must still be there.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { slashMatches } from "../at-list.ts";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

test("an @ typed first into an empty chat shows the names, and Enter picks one without sending", async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = await build({
    stdin: {
      contents: `import { mount } from "./index.ts"; import { createSampleData } from "./sample.ts"; import { createTestClock } from "../clock.ts"; (globalThis as any).__X = { mount, createSampleData, createTestClock };`,
      resolveDir: here,
      loader: "ts",
    },
    bundle: true, format: "iife", write: false, platform: "browser", target: "es2022",
  });
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const p = await browser.newPage();
    await p.setContent(`<div id="root"></div>`);
    await p.addScriptTag({ content: r.outputFiles[0]!.text });
    await p.evaluate(`(() => {
      const { mount, createSampleData, createTestClock } = window.__X;
      const clock = createTestClock();
      const sample = createSampleData().data;
      const all = [{ id: "a1", name: "Mira", kind: "agent" }];
      const get = (q, i) => q === "session.me" ? Promise.resolve({ id: "me" }) : q === "session.principals" ? Promise.resolve(all) : sample.get(q, i);
      mount(document.getElementById("root"), { view: "room", id: "calls", theme: "light", data: { ...sample, get }, now: clock.now, later: clock.later, onAction() {}, onOpen() {} });
    })()`);
    const field = p.locator("#rm-field");
    await field.waitFor();
    await field.click();
    await p.keyboard.type("@");
    await p.locator("[role=option]", { hasText: "Mira" }).waitFor({ timeout: 3000 });
    await p.keyboard.press("Enter");
    assert.equal(await field.inputValue(), "@Mira ");
    await field.fill("");
    await p.keyboard.type("/");
    await p.locator("[role=option]", { hasText: "Side question" }).waitFor({ timeout: 3000 });
    await p.keyboard.press("Enter");
    assert.equal(await field.inputValue(), "/btw ");
  } finally {
    await browser.close();
  }
});

test("only a box that is one \"/word\" offers actions", () => {
  const all = [{ name: "Side question", hint: "" }, { name: "Stop", hint: "" }];
  assert.deepEqual(slashMatches(all, "/").map((a) => a.name), ["Side question", "Stop"]);
  assert.deepEqual(slashMatches(all, "/qu").map((a) => a.name), ["Side question"]);
  assert.deepEqual(slashMatches(all, "see /st"), []);
  assert.deepEqual(slashMatches(all, "/btw what"), []);
});

test("a list opened from the message box stays when the room is redrawn, as it is while a reply is written", async () => {
  const s = await openSurface("room", { size: { width: 900, height: 760 } });
  try {
    await s.waitFor("#rm-field");
    await s.page.click("#rm-field");
    await s.page.keyboard.type("/");
    await s.waitFor("[role=option]");
    // the field on screen is marked, so the redraw is seen to have happened
    await s.page.evaluate(() => {
      (document.querySelector("#rm-field") as HTMLElement).dataset["old"] = "1";
      (document.querySelector(".v2-room") as HTMLElement).style.width = "430px";
    });
    await s.page.waitForFunction(() => !(document.querySelector("#rm-field") as HTMLElement).dataset["old"]);
    await s.waitFor("[role=option]");
    await s.page.keyboard.press("Escape");
    assert.equal(await s.page.evaluate(() => document.querySelectorAll(".v2-at").length), 0, "Escape closes the list, and the key reaches it");
  } finally {
    await s.close();
  }
});

test("a name written inside a sentence sits on the line with the words around it", async () => {
  const s = await openSurface("room", { size: { width: 900, height: 760 } });
  try {
    await s.waitFor(".rm-conv");
    const off = await s.page.evaluate(() => {
      const d = document.createElement("div");
      d.className = "md";
      d.innerHTML = `<p>Hello <span class="mref"><span class="face" style="display:inline-block;width:16px;height:16px"></span>Dex</span> there</p>`;
      (document.querySelector(".rm-conv") as HTMLElement).appendChild(d);
      const top = (n: Node): number => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return r.getBoundingClientRect().top;
      };
      const p = d.firstElementChild as HTMLElement;
      return Math.abs(top(p.firstChild as Node) - top((p.querySelector(".mref") as HTMLElement).lastChild as Node));
    });
    assert.ok(off <= 1, "the name is off by " + off + " px");
  } finally {
    await s.close();
  }
});
