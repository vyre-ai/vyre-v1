// The keys of Send now, pressed in a real browser: the pair, a cut with words selected, and what the line under a waiting message looks like.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/room/send-now.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);
const F = "#rm-field";
const open = async (more: { theme?: "dark"; size?: { width: number; height: number } } = {}): Promise<Opened> => {
  const s = await openSurface("room", { start: ["thread:replies"], ...more });
  await s.waitFor(F);
  await s.page.waitForSelector("[data-act=stop]");
  return s;
};
const did = async (s: Opened, name: string): Promise<number> => JSON.stringify(await s.calls()).split(`"${name}"`).length - 1;
const value = (s: Opened): Promise<string> => s.page.evaluate(`document.querySelector("${F}").value`);

test("Ctrl+Enter sends the words and has them read now; Ctrl+B moves what runs", async () => {
  const s = await open();
  await s.fill(F, "use the new plan");
  await s.press(F, "Control+Enter");
  await s.page.waitForSelector(':text("goes on in the background")');
  assert.equal(await did(s, "room.now"), 1);
  assert.equal(await value(s), "");
  await s.press(F, "Control+b");
  await s.page.waitForFunction(() => true);
  assert.equal(await did(s, "room.background"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("Escape stops the work while the focus is on a button, not only in the box", async () => {
  const s = await open();
  await s.press("[data-act=stop]", "Escape");
  await s.page.waitForSelector("[data-act=stop]", { state: "detached" });
  assert.equal(await did(s, "room.stop"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("Escape stops the work after clicking a message, where the page itself has the focus", async () => {
  const s = await open();
  await s.page.evaluate(`(() => { const i = document.createElement("input"); i.id = "outside-field"; document.body.append(i); })()`);
  await s.page.focus("#outside-field");
  await s.page.keyboard.press("Escape");
  assert.equal(await did(s, "room.stop"), 0, "Escape in a field outside the room does not stop the work");
  await s.page.evaluate(`document.querySelector("#outside-field").remove()`);
  await s.page.click(".msg");
  const active = await s.page.evaluate("document.activeElement?.tagName");
  assert.equal(active, "BODY", "clicking a message leaves the focus on the page");
  await s.page.keyboard.press("Escape");
  await s.page.waitForSelector("[data-act=stop]", { state: "detached" });
  assert.equal(await did(s, "room.stop"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("Ctrl+X then Ctrl+S sends now, and with words selected Ctrl+X is still a cut", async () => {
  const s = await open();
  await s.fill(F, "use the new plan");
  await s.press(F, "Control+a");
  await s.press(F, "Control+x");
  assert.equal(await value(s), "", "the words are cut");
  await s.press(F, "Control+s");
  assert.equal(await did(s, "room.now"), 0);
  await s.fill(F, "use the new plan");
  await s.press(F, "End");
  await s.press(F, "Control+x");
  assert.equal(await value(s), "use the new plan");
  await s.press(F, "Control+s");
  await s.page.waitForSelector(':text("goes on in the background")');
  assert.equal(await did(s, "room.now"), 1);
  await s.close();
});

for (const theme of ["light", "dark"] as const)
  test(`a command moved to the background gets its own line, and Stop on it ends it, ${theme}`, async () => {
    const s = await open(theme === "dark" ? { theme } : {});
    await s.press(F, "Control+b");
    await s.waitFor(".wk-left [data-act='bg-stop']");
    if (process.env["SHOTS"]) await (s.page as unknown as { screenshot(o: { path: string }): Promise<unknown> }).screenshot({ path: `${process.env["SHOTS"]}/background-${theme}.png` });
    await s.page.click(".wk-left [data-act='bg-stop']");
    await s.page.waitForFunction(() => !document.querySelector(".wk-left"));
    assert.equal(await did(s, "room.running.stop"), 1);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });

for (const theme of ["light", "dark"] as const)
  test(`a waiting message shows Send now and Edit inside the chat, ${theme}, on a narrow screen`, async () => {
    const s = await open({ size: { width: 420, height: 800 }, ...(theme === "dark" ? { theme } : {}) });
    await s.fill(F, "and check the prices");
    await s.press(F, "Enter");
    await s.waitFor("[data-act='queued-now']");
    if (process.env["SHOTS"]) await (s.page as unknown as { screenshot(o: { path: string }): Promise<unknown> }).screenshot({ path: `${process.env["SHOTS"]}/sendnow-${theme}.png` });
    const box: { right: number; wide: number; lines: number } = await s.page.evaluate(`(() => { const e = document.querySelector(".rm-waits"); const b = document.querySelector("[data-act='queued-now']").getBoundingClientRect(); return { right: e.getBoundingClientRect().right, wide: innerWidth, lines: b.height }; })()`);
    assert.ok(box.right <= box.wide, "nothing is cut off at the side");
    assert.ok(box.lines < 32, "the words stand on one line");
    await s.close();
  });
