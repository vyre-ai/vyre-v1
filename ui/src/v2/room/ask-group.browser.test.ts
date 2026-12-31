// A grouped card: what its yes covers, what it leaves waiting, and what a change or a failure does.
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const YES = ".askgroup .prb > [data-act]:not(.undo)";

async function open(chat: string, first: string): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_" + chat });
  await s.waitFor(first);
  await s.advance(900);
  return s;
}
const sent = async (s: Opened): Promise<string[]> => (await s.calls()).filter((c) => c.name === "room.answer").map((c) => `${String((c.input as { ask: string }).ask).replace(/.*-/, "")} ${String((c.input as { answer: string }).answer)}`);
const act = (s: Opened, name: string, input: Record<string, unknown>): Promise<unknown> => s.page.evaluate(([n, i]) => window.__v2.provider!.act(n as string, i as Record<string, unknown>), [name, input] as const);

/** Scroll the card to its last line. */
async function toEnd(s: Opened): Promise<void> {
  await s.page.locator(".askgroup .askwords").evaluate((box) => {
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event("scroll"));
  });
  await s.advance(900);
  await s.waitFor('.askgroup [data-act="gyes"]');
}

/** Open every item, and reach the end of them. */
async function readAll(s: Opened): Promise<void> {
  await s.page.locator('.askgroup [data-act="gread"]').click();
  await s.advance(900);
  await toEnd(s);
}

test("requests with one word are one card, and no yes is offered before their words were opened", async () => {
  const s = await open("group", ".askgroup");
  assert.equal(await s.count(".askc[data-ask]"), 1);
  assert.equal(await s.count(".askbar"), 0);
  assert.equal(await s.text(".askgroup header b"), "3 emails to review");
  assert.equal(await s.count(".askgroup .gitem"), 3);
  assert.equal(await s.count(".askgroup .gfull"), 0);
  assert.equal(await s.text(YES), "Show all 3");
  assert.equal(await s.count('.askgroup [data-answer="yes"]'), 0);
  await readAll(s);
  assert.equal(await s.count(".askgroup .gfull"), 3);
  assert.equal(await s.text(YES), "Send 3");
  assert.deepEqual(await sent(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("an item left out is not covered and stays waiting, and each other one gets its own answer", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  await s.page.locator('.askgroup .gitem[data-item="tk_hold_luis"] .gleave').click();
  assert.equal(await s.text(YES), "Send 2");
  assert.equal(await s.count(".askgroup .gitem.out"), 1);
  await s.advance(900);
  await s.page.locator(YES).click();
  await s.page.waitForTimeout(600);
  assert.deepEqual(await sent(s), ["dana yes", "amy yes"]);
  assert.equal(await s.count(".askgroup"), 0);
  assert.equal(await s.count(".askc[data-ask]"), 1);
  assert.match(await s.text(".askc[data-ask]"), /luis\.vega/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("an item that changed under a press is not covered by it, and the card has to be read to its end again", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  const box = (await s.page.locator(YES).boundingBox())!;
  await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await s.page.mouse.down();
  await act(s, "room.hold.change", { task: "tk_hold_luis", digest: "other" });
  await s.waitFor(".askgroup .chg");
  await s.page.mouse.up();
  await s.page.waitForTimeout(400);
  assert.deepEqual(await sent(s), []);
  assert.equal(await s.page.locator('.askgroup [data-act="gyes"]').isVisible(), false);
  await toEnd(s);
  await s.page.locator(YES).click();
  await s.page.waitForTimeout(600);
  assert.deepEqual(await sent(s), ["dana yes", "luis yes", "amy yes"]);
  await s.close();
});

test("an item added under a press is not covered by it", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  const box = (await s.page.locator(YES).boundingBox())!;
  await s.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await s.page.mouse.down();
  await act(s, "room.hold.add", { thread: "th_hold_group", name: "late" });
  await s.waitFor('.askgroup .gitem[data-item="tk_hold_late"]');
  await s.page.mouse.up();
  await s.page.waitForTimeout(400);
  assert.deepEqual(await sent(s), []);
  assert.equal(await s.text(".askgroup header b"), "4 emails to review");
  assert.equal(await s.text(YES), "Show all 4");
  await s.advance(900);
  await readAll(s);
  assert.equal(await s.count(".askgroup .askwords img"), 0);
  assert.match(await s.text('.askgroup .gitem[data-item="tk_hold_late"]'), /<img src=x onerror=alert\(1\)>/);
  assert.match(await s.text('.askgroup .gitem[data-item="tk_hold_late"]'), /<b>thing<\/b>/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("when one does not go, the others keep their result and that one says so", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  await act(s, "room.hold.fail", { task: "tk_hold_luis" });
  await s.page.locator(YES).click();
  await s.waitFor(".askc .askwhy");
  await s.page.waitForTimeout(400);
  assert.deepEqual(await sent(s), ["dana yes", "luis yes", "amy yes"]);
  assert.equal(await s.count(".askc[data-ask]"), 1);
  assert.match(await s.text(".askc[data-ask]"), /luis\.vega/);
  assert.match(await s.text(".askc .askwhy"), /Not sent: The mail server did not take it\./);
  await s.close();
});

test("No turns down only what is not left out", async () => {
  const s = await open("group", ".askgroup");
  await s.page.locator('.askgroup .gitem[data-item="tk_hold_amy"] .gleave').click();
  await s.advance(900);
  await s.page.locator(".askgroup .prb > .undo").click();
  await s.page.waitForTimeout(600);
  assert.deepEqual(await sent(s), ["dana no", "luis no"]);
  assert.match(await s.text(".askc[data-ask]"), /amy\.ross/);
  await s.close();
});

test("deleting and paying keep their own cards, and are counted one by one", async () => {
  const s = await open("nogroup", ".askc[data-ask]");
  assert.equal(await s.count(".askgroup"), 0);
  assert.equal(await s.count(".askc[data-ask], .askbar"), 3);
  assert.match(await s.text(".rm-asks"), /1 of 3/);
  await s.close();
});

test("an item that ends under the mouse stays, says why, and is no longer counted", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  const row = s.page.locator('.askgroup .gitem[data-item="tk_hold_luis"] .gopen');
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await act(s, "room.hold.end", { task: "tk_hold_luis", why: "Luis already answered." });
  await s.waitFor(".askgroup .gitem.out .askwhy");
  assert.match(await s.text(".askgroup .gitem.out .askwhy"), /Luis already answered/);
  assert.equal(await s.text(YES), "Send 2");
  await s.page.mouse.move(2, 2);
  await s.waitFor('.askgroup:not(:has([data-item="tk_hold_luis"]))');
  assert.equal(await s.text(".askgroup header b"), "2 emails to review");
  await s.close();
});

const wait = (s: Opened, ms: number): Promise<unknown> => s.page.evaluate((t: number) => new Promise<void>((done) => setTimeout(done, t)), ms);

test("a yes pressed right after an item changed does nothing, and works a moment later", async () => {
  const s = await open("group", ".askgroup");
  await readAll(s);
  await act(s, "room.hold.change", { task: "tk_hold_luis", digest: "other" });
  await s.waitFor(".askgroup .chg");
  // at the end of the new words at once, so only the short wait stands between the press and an answer
  await s.page.evaluate(() => {
    const box = document.querySelector(".askgroup .askwords")!;
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event("scroll"));
  });
  await s.waitFor('.askgroup [data-act="gyes"]:not([hidden])');
  await s.click(YES);
  await wait(s, 400);
  assert.deepEqual(await sent(s), []);
  await s.advance(900);
  await s.click(YES);
  await wait(s, 600);
  assert.deepEqual(await sent(s), ["dana yes", "luis yes", "amy yes"]);
  await s.close();
});
