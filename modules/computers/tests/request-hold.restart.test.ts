// The page-send hold while an agent drives a tab (R-1), after a worker restart (R-2) and on its way to the side panel, in a real Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { kit } from "./support/browser-kit.ts";
import type { Kit } from "./support/browser-kit.ts";
import { CALL, ROOT, rig as rigIn, sleep } from "./support/hold-rig.ts";

let k: Kit;
test.before(async () => {
  k = await kit();
});
test.after(async () => {
  await k.close();
});
const rig = (html: string, over: { lifeMs?: number } = {}) => rigIn(k, html, over);
const received = () => k.seen.map((s) => `${s.method} ${s.url}`);

test("R-1: the pause stays on for as long as the agent drives the tab: a POST 2.5 seconds after the click is held, and it comes down when the agent leaves the tab", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  r.clock.t += 2_500;
  await r.page.click("#b"); // a late send: the act ended, the agent still drives the tab
  await sleep(300);
  assert.deepEqual(received(), [], "neither the early send nor the late one left");
  assert.equal(r.holds.length, 1, "one card for the act and what followed");
  assert.match(r.holds[0]!.summary, /is about to send 2 requests$/);
  await r.hold.release(r.holds[0]!.id);
  await sleep(300);
  assert.equal(received().length, 2);
  // the agent leaves the tab: the next send is the person's own and is not held, and the pause is taken down
  r.driving.on = false;
  k.seen.length = 0;
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "sent");
  assert.deepEqual(received(), ["POST /cart"]);
  assert.equal(r.holds.length, 1);
  await r.page.close();
});

test("R-2: a worker that restarts mid-hold sends nothing: what it left paused is failed from the browser's own record", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.equal(r.holds.length, 1);
  assert.equal(Object.values(r.store.v).flat().length, 1, "the paused request's id is kept outside the worker");
  r.kill(); // the worker sleeps or restarts: its memory is gone, the browser still holds the request paused
  const next = r.restart();
  await next.recover();
  assert.equal(await r.page.evaluate("window.__done"), "failed", "the page sees a failed fetch");
  assert.deepEqual(received(), [], "nothing was sent");
  assert.deepEqual(r.store.v, {}, "and the record is cleared");
  await r.page.close();
});

test("R-2: a paused request that reaches a worker with no memory of the tab fails, it is not let through and not held without an owner", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL); // Fetch is on in the browser
  r.hold.end(1);
  r.kill();
  r.restart(); // a new worker: it knows nothing of the tab
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  assert.deepEqual(received(), []);
  await r.page.close();
});

test("R-2 (H-2): a worker with no memory of the tab lets a read through and fails a write; recovering the tab takes the pause down, so the page's reads and writes are no longer caught", async () => {
  const r = await rig(`${ROOT}<script>window.__get = () => fetch("/read").then(() => "ok", () => "failed");</script>`);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  r.kill();
  const next = r.restart();
  assert.equal(await r.page.evaluate("window.__get()"), "ok", "a read passes");
  await next.recover(); // the paused POST fails and the pause is taken down for this tab
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  assert.equal(await r.page.evaluate("window.__get()"), "ok");
  k.seen.length = 0;
  r.driving.on = false;
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "sent", "nothing is paused any more");
  await r.page.close();
});

test("R-2: before the extension lets go of a tab, what is paused there is failed, so the debugger's release sends nothing", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  for (const h of r.befores) await h(1); // what cdp.detach and the stray sweep run first
  assert.equal(r.holds[0]!.dropped, true, "the card is withdrawn");
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  const session = await k.cdp(r.page);
  await session.detach().catch(() => undefined); // standard-ok: the extension's own session is the one that matters; a second one may already be closed
  await sleep(300);
  assert.deepEqual(received(), [], "nothing was sent");
  await r.page.close();
});

test("R-2: a worker that restarted and then lets go of the tab fails the old pause first", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  await sleep(300);
  r.kill();
  r.restart(); // no memory
  for (const h of r.befores) await h(1); // the sweep at start lets go of the stray tab: the record fails what was left
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  assert.deepEqual(received(), []);
  await r.page.close();
});

test("end to end: a press, the card reaches the panel, Allow sends exactly once, Don't send fails the page's request and the card is withdrawn", async () => {
  // Allow
  const a = await rig(ROOT);
  await a.hold.begin(1, CALL);
  await a.page.click("#b");
  a.hold.end(1);
  await sleep(300);
  assert.deepEqual(received(), [], "nothing left the browser while the card waits");
  assert.equal(a.panel.length, 1);
  const card = (a.panel[0] as { type: string; card: { id: string; summary: string; card: { requests: string[] } } });
  assert.equal(card.type, "held");
  assert.match(card.card.summary, /is about to send 1 request$/);
  assert.match(card.card.card.requests[0]!, /^POST 127\.0\.0\.1:\d+\/cart$/, "the panel gets lines of method, host and path");
  assert.equal(JSON.stringify(a.panel).includes("card=1"), false, "no body reaches the panel");
  // a second send of the same act joins the same card: the same id again
  await a.page.click("#b");
  await sleep(300);
  assert.deepEqual([...new Set(a.panel.map((m) => (m as { card: { id: string } }).card.id))], [card.card.id], "one card, redrawn");
  assert.equal((a.panel.at(-1) as { card: { card: { requests: string[] } } }).card.card.requests.length, 2);
  // the person allows: the approved chrome_send lets both go, once, as built
  assert.deepEqual(await a.hold.release(card.card.id), { released: 2, gone: 0 });
  a.tell({ event: "held_gone", id: card.card.id, why: "decided" });
  await sleep(300);
  assert.deepEqual(received(), ["POST /cart", "POST /cart"], "each request left exactly once");
  assert.deepEqual(a.panel.at(-1), { type: "held_gone", id: card.card.id });
  assert.deepEqual(await a.hold.release(card.card.id), { released: 0, gone: 0 }, "a second yes sends nothing");
  await a.page.close();
  // Don't send
  const d = await rig(ROOT);
  await d.hold.begin(1, CALL);
  await d.page.click("#b");
  d.hold.end(1);
  await sleep(300);
  const id = (d.panel[0] as { card: { id: string } }).card.id;
  // gate.deny -> the host tells the extension to drop the card (agent.held.drop): its requests fail
  const h = d.holds.find((x) => x.id === id)!;
  h.onDrop?.();
  d.tell({ event: "held_gone", id, why: "dropped" });
  assert.equal(await d.page.evaluate("window.__done"), "failed", "the page sees a failed fetch");
  assert.deepEqual(received(), [], "nothing was sent");
  assert.deepEqual(d.panel.at(-1), { type: "held_gone", id });
  await d.page.close();
});

test("L-3: a request paused before its record landed is failed before the debugger lets go: the sweep that detaches sends nothing", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  r.stall.on = true; // the record never reaches the browser's storage
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  assert.deepEqual(r.store.v, {}, "nothing was recorded");
  for (const h of r.befores) await h(1); // the stray sweep or any detach runs this first
  assert.equal(await r.page.evaluate("window.__done"), "failed");
  const session = await k.cdp(r.page);
  await session.detach().catch(() => undefined); // standard-ok: the extension's own session is the one that matters; a second one may already be closed
  await sleep(300);
  assert.deepEqual(received(), [], "the server saw nothing");
  await r.page.close();
});

test("H-2: after a worker with no memory of the tab fails a write, the pause comes down, so the person's own writes work again", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  r.hold.end(1);
  r.kill();
  r.restart(); // knows nothing of the tab
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "failed", "the first write fails");
  await sleep(200);
  k.seen.length = 0;
  await r.page.click("#b");
  assert.equal(await r.page.evaluate("window.__done"), "sent", "the next write is the person's own and goes out");
  assert.deepEqual(received(), ["POST /cart"]);
  await r.page.close();
});

test("D-1: a card the person is about to Allow is sealed: a request fired just before the press is a new card, and Allow releases only what the card showed", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  await sleep(300);
  assert.equal(r.holds.length, 1);
  const first = r.holds[0]!.id;
  assert.equal(r.hold.seal(first), true, "the check seals the card it reads");
  await r.page.click("#b"); // the page sends again while the person is deciding
  await sleep(300);
  assert.equal(r.holds.length, 2, "the late request is a card of its own");
  assert.match(r.holds[0]!.summary, /is about to send 1 request$/, "the card that was shown did not grow");
  assert.deepEqual(r.hold.rowsOf(first).length, 1);
  assert.deepEqual(await r.hold.release(first), { released: 1, gone: 0 });
  await sleep(300);
  assert.deepEqual(received(), ["POST /cart"], "exactly the request the person saw went out; the late one still waits");
  assert.deepEqual(await r.hold.release(r.holds[1]!.id), { released: 1, gone: 0 });
  await sleep(300);
  assert.equal(received().length, 2);
  assert.equal(r.hold.seal("hld_nothing"), false);
  await r.page.close();
});

test("S-1: a sealed card is still a pending card: the agent leaving the tab and the page sending once more releases nothing, and the pause stays on until every card of the tab is answered", async () => {
  const r = await rig(ROOT);
  r.driving.on = true;
  await r.hold.begin(1, CALL);
  await r.page.click("#b");
  r.hold.end(1);
  await sleep(300);
  const first = r.holds[0]!.id;
  assert.equal(r.hold.seal(first), true); // an Allow check that was then refused (a stale digest)
  r.driving.on = false; // the agent has left the tab
  await r.page.click("#b"); // one more request from the page
  await sleep(300);
  assert.deepEqual(received(), [], "nothing left the browser: neither the sealed card's request nor the new one");
  assert.equal(r.holds.length, 2, "the new request is a card of its own");
  assert.match(r.holds[0]!.summary, /is about to send 1 request$/);
  // answering the first card does not take the pause down while the second waits
  assert.deepEqual(await r.hold.release(first), { released: 1, gone: 0 });
  await sleep(300);
  assert.deepEqual(received(), ["POST /cart"]);
  await r.page.click("#b");
  await sleep(300);
  assert.deepEqual(received(), ["POST /cart"], "the second card still holds, and so does what comes after it");
  assert.equal(r.holds.length, 2 + 0, "and joins the open card, which is not sealed");
  await r.page.close();
});
