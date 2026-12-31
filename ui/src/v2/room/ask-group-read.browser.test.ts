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

/** Open every item, and reach the end of them. */
async function readAll(s: Opened): Promise<void> {
  await s.page.locator('.askgroup [data-act="gread"]').click();
  await s.advance(900);
  await s.page.locator(".askgroup .askwords").evaluate((box) => {
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event("scroll"));
  });
  await s.advance(900);
  await s.waitFor('.askgroup [data-act="gyes"]');
}

const LONG = "line of words\n\n".repeat(40);
const ALL = ["dana", "luis", "amy"];
const gopen = (s: Opened, name: string): Promise<void> => s.page.locator(`.askgroup .gitem[data-item="tk_hold_${name}"] .gopen`).click();
async function openLong(): Promise<Opened> {
  const s = await open("group", ".askgroup");
  for (const n of ALL) await act(s, "room.hold.change", { task: "tk_hold_" + n, data: { input: { to: [{ address: n + "@tidewater.example" }], subject: "To " + n, text: LONG + "the last line for " + n } } });
  await s.page.waitForFunction(() => document.querySelectorAll(".askgroup .chg").length === 3);
  await s.advance(900);
  return s;
}

test("opening and closing a long item is not reading it: the card still asks to show them", async () => {
  const s = await openLong();
  for (const n of ALL) {
    await gopen(s, n);
    await s.advance(900);
    await gopen(s, n);
    await s.advance(900);
  }
  assert.equal(await s.count('.askgroup [data-act="gyes"]'), 0);
  assert.equal(await s.text(YES), "Show all 3");
  await s.close();
});

test("Show all and then folding each one is not reading them either", async () => {
  const s = await openLong();
  await s.page.locator('.askgroup [data-act="gread"]').click();
  await s.advance(900);
  assert.equal(await s.page.locator('.askgroup [data-act="gyes"]').isVisible(), false, "the end is still below");
  for (const n of ALL) {
    await gopen(s, n);
    await s.advance(900);
  }
  assert.equal(await s.count('.askgroup [data-act="gyes"]'), 0);
  assert.equal(await s.text(YES), "Show all 3");
  await s.close();
});

test("an item read to its end stays read when it is folded, and only the others are asked for", async () => {
  const s = await openLong();
  await gopen(s, "dana");
  await s.advance(900);
  await s.page.locator('.askgroup .gitem[data-item="tk_hold_luis"]').scrollIntoViewIfNeeded();
  await s.advance(900);
  await gopen(s, "dana");
  await s.advance(900);
  for (const n of ["luis", "amy"]) await s.page.locator(`.askgroup .gitem[data-item="tk_hold_${n}"] .gleave`).click();
  await s.advance(900);
  assert.equal(await s.text(YES), "Send 1");
  await s.page.locator('.askgroup .gitem[data-item="tk_hold_luis"] .gleave').click();
  assert.equal(await s.text(YES), "Show all 2");
  await s.close();
});

test("a long item that changes at the end of the old words starts again at its first line", async () => {
  const s = await openLong();
  await readAll(s);
  assert.equal(await s.text(YES), "Send 3");
  await act(s, "room.hold.change", { task: "tk_hold_amy", data: { input: { to: [{ address: "amy@tidewater.example" }], subject: "Other", text: LONG + "other words" } } });
  await s.page.waitForFunction(() => /Other/.test(document.querySelector('.gitem[data-item="tk_hold_amy"]')?.textContent ?? ""));
  await s.advance(900);
  assert.equal(await s.page.locator('.askgroup [data-act="gyes"]').isVisible(), false);
  await s.close();
});
