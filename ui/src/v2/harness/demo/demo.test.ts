// The demo surface, driven in a real browser on its sample: the template for a surface's behaviour tests (ui/src/v2/harness/browser.ts).
import test from "node:test";
// @reads /ui/src/v2/harness/demo/index.ts
// @reads /ui/src/v2/harness/demo/sample.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../browser.ts";

test.after(closeBrowser);

test("the list draws from the sample, a press on Add goes through act and the watched list updates", async () => {
  const s = await openSurface("demo", { view: "list" });
  assert.equal(await s.count(".dm-r"), 3);
  assert.match(await s.text(".dm-h"), /Demo list/);
  await s.click(".dm-add");
  await s.waitFor(".dm-r:nth-child(4)");
  assert.equal(await s.count(".dm-r"), 4);
  const calls = await s.calls();
  assert.ok(calls.some((c) => c.kind === "act" && c.name === "items.add"));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("pressing a row tells the shell what to open, and the composer's sentence adds an item", async () => {
  const s = await openSurface("demo", { theme: "dark" });
  await s.click(".dm-r button");
  assert.deepEqual(
    (await s.events()).filter((e) => e.open).map((e) => e.open),
    [{ kind: "item", id: "1" }],
  );
  assert.equal(await s.say("Draft the letter"), true);
  await s.waitFor(".dm-r:nth-child(4)");
  assert.match(await s.text(), /Draft the letter/);
  assert.equal(await s.say("   "), false);
  await s.close();
});

test("text from data is shown as text, never as markup", async () => {
  const s = await openSurface("demo");
  await s.say("<img src=x onerror=window.__pwned=1>");
  await s.waitFor(".dm-r:nth-child(4)");
  assert.equal(await s.count("img"), 0);
  assert.match(await s.text(), /<img src=x/);
  await s.close();
});

test("pickFile is refused with no gesture, and a press opens the host's picker and gives the surface the file", async () => {
  const none = await openSurface("demo", { probePick: true });
  // asked at load, before anything was pressed: no fresh gesture, so the picker does not open
  assert.match((await none.pickProbe()) ?? "", /only when a person asks/);
  await none.close();
  const s = await openSurface("demo");
  await s.chooseFile(".dm-pick", { name: "notes.txt", text: "hello" });
  await new Promise((r) => setTimeout(r, 100));
  const picked = (await s.events()).filter((e) => e.action?.type === "picked").map((e) => e.action?.["names"]);
  assert.deepEqual(picked, [["notes.txt"]]);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
