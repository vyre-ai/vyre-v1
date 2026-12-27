// The thread open inside a project is in the address: a reload stays in it, and Back goes to the one before.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { closeBrowser, haveBrowser, open } from "./tests/harness.ts";
import type { Harness } from "./tests/harness.ts";

const skip = (await haveBrowser()) ? false : "no Chromium on this machine";
after(() => closeBrowser());
const places = (h: Harness) => h.page.evaluate(() => window.__shell.actions.filter((a) => a["type"] === "history").map((a) => a["place"]));
const went = (h: Harness, id: string, main = false) => h.page.evaluate((a) => window.__shell.ctxOf["room"]?.onAction({ type: "went", ...a }), { id, main });
const go = (h: Harness, place: string) => h.page.evaluate((p) => window.__shell.surface.update({ place: p } as never), place);
const told = (h: Harness) => h.page.evaluate(() => window.__shell.log.filter((l) => l.startsWith("update room view=")));
async function inProject(place: string, fn: (h: Harness) => Promise<void>): Promise<void> {
  const h = await open({ place });
  try {
    await h.page.waitForSelector('[data-stub="room"]');
    await fn(h);
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
}

test("a thread pressed in a project goes into the address, and the main chat is the project itself", { skip }, () => inProject("p/calls", async (h) => {
  await went(h, "thr_a");
  assert.equal((await places(h)).at(-1), "p/calls/t/thr_a");
  await went(h, "thr_b");
  assert.equal((await places(h)).at(-1), "p/calls/t/thr_b");
  await went(h, "thr_main", true);
  assert.equal((await places(h)).at(-1), "p/calls");
}));

test("Back goes to the thread before, then to the main chat, and adds no step of its own", { skip }, () => inProject("p/calls", async (h) => {
  await went(h, "thr_a");
  await went(h, "thr_b");
  const said = (await places(h)).length;
  await go(h, "p/calls/t/thr_a");
  await went(h, "thr_a");
  await go(h, "p/calls");
  await went(h, "thr_main", true);
  assert.deepEqual(await told(h), ["update room view=thr_a", "update room view=home"]);
  assert.equal((await places(h)).length, said, "the address is not written again on the way back");
}));

test("a link that names the main chat keeps its address, so Back is not caught there", { skip }, () => inProject("p/calls/t/thr_main", async (h) => {
  const said = (await places(h)).length;
  await went(h, "thr_main", true);
  assert.equal((await places(h)).length, said);
}));

test("Back from another screen opens the thread the address names, not the one left open there", { skip }, () => inProject("p/calls", async (h) => {
  await went(h, "thr_a");
  await went(h, "thr_b");
  await go(h, "w/data/customers");
  await h.page.waitForSelector('[data-stub="data"]');
  await go(h, "p/calls/t/thr_a");
  await h.page.waitForSelector('[data-stub="room"]');
  const shown = await h.page.evaluate(() => window.__shell.ctxOf["room"]?.view);
  assert.ok((await told(h)).at(-1) === "update room view=thr_a" || shown === "thr_a", "the project shows the thread of the address");
}));
