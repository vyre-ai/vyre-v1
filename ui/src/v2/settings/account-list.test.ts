// Promise: AI accounts shows only numbers the server gave. A row or headline with no known number has no bar and no percent.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { arrange, headline, rowFacts, weekUsed } from "./ai-rows.ts";
import { closeBrowser, openSurface } from "../harness/browser.ts";

const NOW = Date.UTC(2027, 0, 1, 12);
const acct = (n: string, handle: string, more: Record<string, unknown> = {}) => ({ n, handle, state: "ok", week: "Ready", uses: [], ...more });
const ai = (order: string[], limits: Record<string, unknown> = {}) => ({
  order: ["a", "b"], accts: { a: acct("First one", "h1"), b: acct("Second one", "h2") }, live: { limits, read: true, order },
});

test("an account with no known limit has no bar and no number", () => {
  const f = rowFacts(acct("First one", "h1"), undefined, false, "a", NOW);
  assert.deepEqual([f.pct, f.right, f.sub], [undefined, undefined, "Ready"]);
});

test("a row shows the fuller of the session and the week", () => {
  const f = rowFacts(acct("First one", "h1"), { session: { pct: 20 }, week: { pct: 38 } }, false, "a", NOW);
  assert.deepEqual([f.pct, f.right], [38, "38%"]);
});

test("the headline names the first account only when the person saved that order", () => {
  assert.equal(headline(ai([]), false), "2 accounts.");
  assert.equal(headline(ai(["h1"], { h1: { week: { pct: 41 } } }), false), "2 accounts. First one is used first; 41% of this week used.");
  assert.equal(weekUsed(ai([], { h1: { week: { pct: 41 } } }), false), null);
});

test("the saved order comes first, the rest as listed", () => {
  const a = ai(["h2"]);
  assert.deepEqual(arrange(a.order, a.accts, a.live.order), ["b", "a"]);
});

after(closeBrowser);

test("the page draws the face of each agent that runs on an account", async () => {
  const s = await openSurface("settings", { view: "settings" });
  await s.click('[data-a="part"][data-part="ai"]');
  await s.waitFor('[data-panel="ai"]');
  assert.ok((await s.count(".sy-faces svg")) >= 2, "no face was drawn");
  await s.close();
});
