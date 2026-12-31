// A waiting request whose words change: the card says Changed, the old value is crossed out, and no press or hold made for the old words counts.
// @reads /ui/src/v2/room/ask-bar.css
// @reads /ui/src/v2/room/room.css
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

const answers = async (s: Opened): Promise<unknown[]> => (await s.calls()).filter((c) => c.name === "room.answer");

async function open(name: string, first: string): Promise<Opened> {
  const s = await openSurface("room", { view: "room", id: "c:th_hold_" + name });
  await s.waitFor(first);
  await s.advance(700);
  return s;
}

async function over(s: Opened, selector: string): Promise<{ x: number; y: number }> {
  const box = (await s.page.locator(selector).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await s.page.mouse.move(at.x, at.y);
  return at;
}

/** The words of a waiting request change on the server. */
const change = (s: Opened, task: string, to: { data?: Record<string, unknown>; digest?: string }): Promise<unknown> => s.page.evaluate(([t, x]) => window.__v2.provider!.act("room.hold.change", { task: t as string, ...(x as object) }), [task, to] as const);
/** Holds the button a little longer than a full hold takes. */
const fullHold = async (s: Opened): Promise<void> => s.page.waitForTimeout(Number(await s.page.locator(".askbar").getAttribute("data-ms")) + 200);

test("a delete whose name changes says Changed, shows the old name crossed out, and a hold under way starts over", async () => {
  const s = await open("bar", ".askbar[data-ms] .press");
  assert.equal(await s.count(".askbar .chg"), 0);
  await over(s, ".askbar[data-ms] .press");
  await s.page.mouse.down();
  await s.waitFor(".askbar.holding");
  await change(s, "tk_hold_bar", { data: { gone: "new-list.csv" } });
  await s.waitFor(".askbar .chg");
  assert.match(await s.text(".askbar .chg"), /^Changed$/);
  assert.match(await s.text(".askbar .tx"), /new-list\.csv/);
  assert.match(await s.text(".askbar .tx s"), /old-list\.csv/);
  await fullHold(s);
  assert.equal(await s.count(".askbar.holding"), 0);
  await s.page.mouse.up();
  assert.deepEqual(await answers(s), []);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a hold starts over even where the bar reads the same", async () => {
  const s = await open("bar", ".askbar[data-ms] .press");
  await over(s, ".askbar[data-ms] .press");
  await s.page.mouse.down();
  await s.waitFor(".askbar.holding");
  await change(s, "tk_hold_bar", { digest: "other" });
  await s.waitFor(".askbar .chg");
  await fullHold(s);
  await s.page.mouse.up();
  assert.deepEqual(await answers(s), []);
  await s.close();
});

test("on a card the old value is crossed out, and a press right after the change sends nothing", async () => {
  const s = await open("limits", ".askc[data-ask] header b");
  const rows = (month: string) => ({ data: { rows: [{ label: "Agent", text: "Post" }, { label: "Daily limit", text: "$5.00" }, { label: "Monthly limit", text: month }] } });
  const yes = s.page.locator('.askc button[data-answer="yes"]');
  await change(s, "tk_hold_limits", rows("$58.00"));
  await s.waitFor(".askc .chg");
  assert.equal(await s.text(".askc mark"), "$58.00");
  assert.equal(await s.text(".askc .hrow s"), "$49.00");
  await yes.click();
  await s.page.waitForTimeout(200);
  assert.deepEqual(await answers(s), []);
  await s.advance(900);
  await yes.click();
  await s.page.waitForTimeout(200);
  assert.equal((await answers(s)).length, 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});
