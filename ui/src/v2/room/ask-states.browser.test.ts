// An ask that nobody has to answer any more: one quiet line with why. Under the mouse the card stays, dead, until the mouse moves away.
// @reads /ui/src/v2/room/ask-bar.css
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const WHY = "the list was already filed";
const LINE = "Not needed: " + WHY;
const answers = async (s: Opened): Promise<unknown[]> => (await s.calls()).filter((c) => c.name === "room.answer");

async function open(name: string, first: string): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_" + name });
  await s.waitFor(first);
  await s.advance(700);
  return s;
}

/** What the Gate does when nobody has to answer any more. */
const end = (s: Opened, task: string): Promise<unknown> => s.page.evaluate(([t, why]) => window.__v2.provider!.act("room.hold.end", { task: t, why }), [task, "Dropped: " + WHY + "."] as const);

async function over(s: Opened, selector: string): Promise<{ x: number; y: number }> {
  const box = (await s.page.locator(selector).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await s.page.mouse.move(at.x, at.y);
  return at;
}

test("an ask that ended unanswered is one quiet line with why, and the others still wait", async () => {
  const s = await open("gone", ".askbar[data-ms] .press");
  assert.equal(await s.count(".askbar"), 1);
  assert.match(await s.text(".v2-room"), /Not needed: the clinic list was already filed/);
  assert.doesNotMatch(await s.text(".v2-room"), /Dropped:/);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("with the mouse elsewhere the bar leaves at once", async () => {
  const s = await open("bar", ".askbar[data-ms] .press");
  await end(s, "tk_hold_bar");
  await s.page.waitForFunction(() => !document.querySelector(".askbar"));
  assert.ok((await s.text(".v2-room")).includes(LINE));
  assert.deepEqual(await answers(s), []);
  await s.close();
});

test("under the mouse the bar stays where it was with dead buttons, and leaves when the mouse moves away", async () => {
  const s = await open("bar", ".askbar[data-ms] .press");
  const before = (await s.page.locator(".askbar").boundingBox())!;
  const at = await over(s, ".askbar[data-ms] .press");
  await end(s, "tk_hold_bar");
  await s.waitFor(".askbar.gone");
  assert.equal(await s.count(".askbar.gone button:disabled"), 2);
  assert.equal(await s.count(".askbar[data-ms]"), 0);
  assert.ok((await s.text(".askbar.gone")).includes(LINE));
  const after = (await s.page.locator(".askbar.gone").boundingBox())!;
  assert.ok(Math.abs(after.y + after.height - (before.y + before.height)) <= 2, `the bar moved: ${before.y} to ${after.y}`);

  // a late press: nothing is sent, held or clicked
  await s.page.mouse.down();
  await s.page.waitForTimeout(300);
  assert.equal(await s.count(".askbar.holding"), 0);
  await s.page.mouse.up();
  await s.page.mouse.click(at.x, at.y);
  await s.page.keyboard.down("Space");
  await s.page.waitForTimeout(300);
  await s.page.keyboard.up("Space");
  assert.deepEqual(await answers(s), []);
  assert.equal(await s.count(".askbar.gone"), 1);

  await s.page.mouse.move(4, 4);
  await s.page.waitForFunction(() => !document.querySelector(".askbar"));
  assert.ok((await s.text(".v2-room")).includes(LINE));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a hold under way when the ask ends sends nothing", async () => {
  const s = await open("bar", ".askbar[data-ms] .press");
  await over(s, ".askbar[data-ms] .press");
  await s.page.mouse.down();
  await s.waitFor(".askbar.holding");
  await end(s, "tk_hold_bar");
  await s.waitFor(".askbar.gone");
  await s.page.waitForTimeout(5500);
  await s.page.mouse.up();
  assert.deepEqual(await answers(s), []);
  await s.close();
});

test("a card under the mouse goes dead, says why, and leaves when the mouse moves away", async () => {
  const s = await open("page", ".askc[data-ask] header b");
  await over(s, ".askc[data-ask] header b");
  await end(s, "tk_hold_page");
  await s.waitFor(".askc .askwhy");
  assert.equal(await s.text(".askc .askwhy"), LINE);
  assert.equal(await s.count('.askc [data-act="answer"]'), 0);
  assert.equal(await s.count(".askc .prb > :is(.do, .undo):disabled"), 2);
  assert.deepEqual(await answers(s), []);

  await s.page.mouse.move(4, 4);
  await s.page.waitForFunction(() => !document.querySelector(".askc"));
  assert.ok((await s.text(".v2-room")).includes(LINE));
  assert.deepEqual(s.errors(), []);
  await s.close();
});
