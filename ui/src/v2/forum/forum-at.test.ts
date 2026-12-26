// The @ list in the Forum's own box, driven in a real browser.
import test from "node:test";
// @reads /ui/src/v2/forum/index.ts
// @reads /ui/src/v2/forum/call.ts
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);
const open = (o: Parameters<typeof openSurface>[1] = {}) => openSurface("forum", { now: "2026-12-17T09:00:00Z", ...o });

const listed = "[...document.querySelectorAll('.v2-at [role=option]')].map((r) => r.firstChild.textContent)";

test("typing @ in a project's box lists agents and people, and Enter writes the name without posting", async () => {
  const s = await open({ id: "prj_calls" });
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-pt");
  await s.fill(".f-comp textarea", "Please look @O");
  await s.waitFor(".v2-at [role=option]");
  assert.deepEqual(await s.page.evaluate(listed), ["Otto", "Ana Ortiz"]);
  await s.press(".f-comp textarea", "Enter");
  assert.equal(await s.page.evaluate("document.querySelector('.f-comp textarea').value"), "Please look @Otto ");
  assert.equal(await s.count(".v2-at"), 0);
  assert.equal((await s.calls()).filter((c) => c.kind === "act").length, 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("on the whole Forum the @ list offers people only", async () => {
  const s = await open();
  await s.page.evaluate("window.__v2.surface.update({ ownBox: true }); 0");
  await s.waitFor(".f-pt");
  await s.fill(".f-comp textarea", "@O");
  await s.waitFor(".v2-at [role=option]");
  assert.deepEqual(await s.page.evaluate(listed), ["Ana Ortiz"]);
  await s.close();
});
