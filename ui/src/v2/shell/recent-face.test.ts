// The last talks on Home: a person's initials stand white in their circle; the row's grey "who" rule must not reach them.
// @reads /ui/src/v2/shell/shell.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const ok = await haveBrowser();
test.after(closeBrowser);

test("a person's initials in the recent list are white, in light and dark", { skip: ok ? false : "no Chromium on this machine" }, async () => {
  for (const theme of ["light", "dark"] as const) {
    const h = await open({ theme, reads: { "shell.chats": [{ id: "cht_sam", title: "Sam Ortiz", at: 0, agents: [], people: ["usr_sam"] }], "shell.people": { usr_sam: "Sam Ortiz" } } });
    try {
      const face = h.page.locator(".x7-go .vfp");
      await face.waitFor({ state: "attached" });
      assert.equal(await face.evaluate((e) => getComputedStyle(e).color), "rgb(255, 255, 255)", theme);
      assert.equal(await face.evaluate((e) => getComputedStyle(e).width), "20px", theme);
    } finally {
      await h.close();
    }
  }
});
