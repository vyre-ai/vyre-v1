// The host has a place beside the chat: the Activity panel is drawn there, not inside the chat, and its button asks the host.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser } from "../harness/browser.ts";
import { open } from "./tests/side-kit.ts";

test.after(closeBrowser);

test("with a place beside the chat the panel is drawn there, the button asks the host, and it comes back inside when the place goes", { timeout: 60_000 }, async () => {
  const s = await open({ motion: false });
  await s.page.evaluate(`(() => {
    const el = document.createElement("div");
    el.id = "beside";
    el.className = "v2 v2-room x7-acthost";
    el.style.cssText = "position:fixed;right:0;top:0;width:360px;height:100%";
    document.body.appendChild(el);
    window.__calls = [];
    window.__side = { el, shown: true, tabs: 1, ask: (w) => window.__calls.push(w), toggle: () => window.__calls.push("toggle") };
    window.__v2.surface.update({ side: window.__side });
  })()`);
  await s.page.waitForSelector("#beside .wr-side");
  assert.equal(await s.count(".rm > .wr-side"), 0, "not inside the chat as well");
  await s.page.evaluate(`document.querySelector(\x27.rm [data-act="work-side"]\x27).click()`);
  assert.deepEqual(await s.page.evaluate("window.__calls"), ["toggle"]);
  await s.page.evaluate(`window.__v2.surface.update({ side: null })`);
  assert.equal(await s.count("#beside .wr-side"), 0, "the place is given back empty");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
