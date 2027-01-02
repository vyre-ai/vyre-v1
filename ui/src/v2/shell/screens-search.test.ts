// A screen is found in search by its name, also when the product's search answers with nothing.
// @reads /ui/src/v2/shell/actions.ts
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";

const skip = (await haveBrowser()) ? false : "no Chromium on this machine";
test.after(closeBrowser);

const look = async (kind: string, typed: string, want: string): Promise<void> => {
  const h = await open({ reads: { "shell.search": [], "shell.search_old": [], "session.space": { id: "spc_1", kind, name: "Northwind" } } });
  try {
    await h.page.click('[data-act="search"]');
    await h.page.keyboard.type(typed);
    await h.page.click(`.pal-r:has-text("${want}")`);
    // the window that opened is headed TV (the surface itself renames it Personal TV once it has mounted)
    await h.page.waitForSelector('.sg-pt b:text-is("TV")', { state: "attached" });
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
};

test("typing tv finds the TV", { skip }, () => look("team", "tv", "TV"));
test("somebody by themselves finds it as Personal TV", { skip }, () => look("personal", "tv", "Personal TV"));

for (const [typed, title] of [["web", "Websites"], ["forms", "Forms"], ["apps", "Apps"]] as const) {
  test(`typing ${typed} finds ${title} and opens it`, { skip }, async () => {
    const h = await open({ reads: { "shell.search": [], "shell.search_old": [] } });
    try {
      await h.page.click('[data-act="search"]');
      await h.page.keyboard.type(typed);
      await h.page.click(`.pal-r:has-text("${title}")`);
      await h.page.waitForSelector(`.sg-pt b:text-is("${title}")`, { state: "attached" });
      assert.deepEqual(h.errors, []);
    } finally {
      await h.close();
    }
  });
}
