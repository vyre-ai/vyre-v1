// A chat in a project names the project in its header, and pressing that opens the project (the drawing).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeOwn, withHome } from "./tests/phone-kit.ts";

after(closeOwn);

test("the header of a project chat opens the project", async () => {
  const p = await withHome(() => {}, {}, "thread", "calls:followup");
  await p.waitForSelector(".cap-proj");
  assert.equal(await p.locator(".at-top .cap small").innerText(), "Book 10 demo calls");
  await p.click(".cap-proj");
  const opened = await p.evaluate(() => window.__ev.flatMap((e) => (e.open ? [e.open] : [])));
  assert.deepEqual(opened.at(-1), { kind: "goal", id: "calls" });
  await p.close();
});
