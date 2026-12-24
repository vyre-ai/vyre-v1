// Every kind of file on the file page, drawn once in light and once in dark. Its own file: it opens each sample, so it takes longest.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface, type Harness } from "../library/test-compat.ts";
import { FILES } from "./sample.ts";

const open = (o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => openSurface(import.meta.dirname, { view: "file", ...o });

after(async () => {
  await closeBrowser();
});

test("every file kind draws, light and dark, with no page error", async () => {
  // Side by side: one after the other comes close to the time limit on a busy machine.
  await Promise.all((["light", "dark"] as const).map(async (theme) => {
    const h = await open({ id: "pricing", theme });
    await h.ready();
    for (const id of Object.keys(FILES)) {
      await h.remount({ id, theme });
      await h.ready();
      assert.ok((await h.page.locator(".hs").count()) === 1, `${id} has its head`);
    }
    assert.deepEqual(h.errors, [], theme);
    await h.close();
  }));
});
