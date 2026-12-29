// The count of set-aside windows opens a small menu under itself: one row a window, each to open or close, by pointer or keyboard.
// @reads /ui/src/v2/shell/tests/harness-entry.ts
// @reads /ui/src/v2/shell/shell.css
import assert from "node:assert/strict";
import type { Harness } from "./tests/harness.ts";
import { t, texts, withShell } from "./tests/shell-kit.ts";

const chats = [{ id: "t9", title: "Fixing the printer", at: 9, agents: ["agt_mira"], people: [] }];
const open = (h: Harness, target: Record<string, string>) => h.page.evaluate((x) => window.__shell.ctxOf["room"]?.onOpen(x), target);
/* Book 10 demo calls (it waits for a yes) set aside, then Mail alone, set aside by a chat where an agent works, with Library beside it: two open, two set aside */
async function four(h: Harness): Promise<void> {
  await h.page.click('.x7-panel[data-id="calls"] .x7-pn');
  await h.page.click('.sg-pane [data-act="shelve"]');
  await open(h, { kind: "mail" });
  await open(h, { kind: "chat", id: "t9", title: "Fixing the printer" });
  await open(h, { kind: "library" });
}
const withFour = (fn: (h: Harness) => Promise<void>, width = 1280) =>
  withShell(async (h) => { await four(h); await fn(h); }, { reads: { "shell.chats": chats, "shell.working": ["t9"] }, width });
const rows = (h: Harness) => h.page.$$eval(".x7-winm .x7-wr", (r) => r.map((x) => [x.querySelector(".x7-wn")?.textContent, x.querySelector(".x7-ws")?.textContent ?? ""]));
const menus = (h: Harness) => h.page.$$eval(".x7-winm", (e) => e.length);
const focused = (h: Harness) => h.page.evaluate(() => document.activeElement?.querySelector(".x7-wn")?.textContent ?? document.activeElement?.getAttribute("aria-label"));

t("the count opens a small menu right under it, over what is open, and no full page", () =>
  withFour(async (h) => {
    await h.page.click(".x7-ov");
    const at = await h.page.evaluate(() => {
      const b = document.querySelector(".x7-ov")!.getBoundingClientRect(), m = document.querySelector(".x7-winm")!.getBoundingClientRect();
      return { gap: m.top - b.bottom, w: m.width, holds: m.left <= b.left && m.right >= b.right - 1 };
    });
    assert.ok(at.gap >= 0 && at.gap <= 12, "right under the count: " + at.gap);
    assert.ok(at.w <= 360, "small: " + at.w);
    assert.ok(at.holds, "it stands under the count");
    assert.equal(await h.page.getAttribute(".x7-ov", "aria-expanded"), "true");
    assert.equal(await h.page.$$eval(".sg-pane", (e) => e.length), 2, "what is open stays on screen");
  }));

t("one row a window, open ones first, with how it stands and a way to close each", () =>
  withFour(async (h) => {
    await h.page.click(".x7-ov");
    await h.page.waitForSelector(".x7-winm .x7-ws");
    assert.deepEqual(await texts(h, ".x7-winm .x7-wh"), ["Open", "Minimized"]);
    assert.deepEqual(await rows(h), [["Fixing the printer", "Working"], ["Library", ""], ["Mail", ""], ["Book 10 demo calls", "Needs you"]]);
    assert.equal(await h.page.$$eval(".x7-winm .x7-wr .x7-wx[aria-label^='Close ']", (e) => e.length), 4);
    assert.equal(await h.page.$$eval(".x7-winm .x7-wr:first-of-type .v2-faces, .x7-winm .v2-faces", (e) => e.length > 0), true, "an agent's row shows the agent's face");
    const tall = await h.page.$$eval(".x7-winm .x7-wgo", (e) => e.map((x) => x.getBoundingClientRect().height));
    assert.ok(tall.every((n) => n >= 32 && n <= 44), "one line a row: " + tall.join());
  }));

t("a press outside or Escape closes it, and the count closes it too", () =>
  withFour(async (h) => {
    await h.page.click(".x7-ov");
    await h.page.mouse.click(8, 700);
    assert.equal(await menus(h), 0, "outside");
    await h.page.click(".x7-ov");
    await h.page.keyboard.press("Escape");
    assert.equal(await menus(h), 0, "Escape");
    assert.equal(await focused(h), "2 minimized", "the keyboard is back on the count");
    await h.page.click(".x7-ov");
    await h.page.click(".x7-ov");
    assert.equal(await menus(h), 0, "pressed again");
  }));

t("arrows move along the rows and to the close button, and Enter opens", () =>
  withFour(async (h) => {
    await h.page.click(".x7-ov");
    assert.equal(await focused(h), "Fixing the printer");
    await h.page.keyboard.press("ArrowDown");
    await h.page.keyboard.press("ArrowDown");
    await h.page.keyboard.press("ArrowDown");
    assert.equal(await focused(h), "Book 10 demo calls");
    await h.page.keyboard.press("ArrowRight");
    assert.equal(await focused(h), "Close Book 10 demo calls");
    await h.page.keyboard.press("ArrowLeft");
    await h.page.keyboard.press("Enter");
    assert.equal(await menus(h), 0);
    assert.ok((await h.page.$$eval(".sg-pane", (e) => e.map((x) => (x as HTMLElement).dataset.key))).includes("room.calls"));
  }));

t("closing from the menu closes that window; the menu stays until nothing is set aside", () =>
  withFour(async (h) => {
    await h.page.click(".x7-ov");
    await h.page.click('.x7-winm [aria-label="Close Library"]');
    assert.equal(await h.page.$$eval(".sg-pane[data-kind=library]", (e) => e.length), 0, "an open window is closed");
    assert.equal(await menus(h), 1);
    await h.page.click('.x7-winm [aria-label="Close Mail"]');
    assert.equal(await menus(h), 1);
    await h.page.click('.x7-winm [aria-label="Close Book 10 demo calls"]');
    assert.equal(await menus(h), 0);
    assert.equal(await h.page.$$eval(".x7-ov", (e) => e.length), 0);
  }));

t("many windows scroll inside the menu, and it fits a narrow window", () =>
  withFour(async (h) => {
    /* each other chat sets the one before it aside (a tool beside a chat is a tab, not a window of its own) */
    for (let i = 10; i < 24; i++) await open(h, { kind: "chat", id: `t${i}`, title: `Side job ${i}` });
    await open(h, { kind: "mail" });
    await h.page.click(".x7-ov");
    const box = await h.page.$eval(".x7-winm", (m) => { const r = m.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, scrolls: m.scrollHeight > m.clientHeight }; });
    assert.ok(box.scrolls, "it scrolls");
    assert.ok(box.left >= 0 && box.right <= 420 && box.bottom <= 800, JSON.stringify(box));
  }, 420));

t("on a narrow window every button of the top line is on screen and can be pressed, with every count showing", () =>
  withFour(async (h) => {
    const off = await h.page.$$eval(".sg-top button", (all) => all.map((b) => ({ name: b.getAttribute("aria-label") ?? b.getAttribute("title") ?? b.textContent ?? "", r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 16 || r.left < 0 || r.right > 420).map(({ name, r }) => `${name} ${Math.round(r.left)}-${Math.round(r.right)}`));
    assert.deepEqual(off, []);
  }, 420));

t("with Home over the windows, pressing an open one in the menu brings you to it", () =>
  withFour(async (h) => {
    const covered = () => h.page.$eval(".sg", (e) => e.classList.contains("x7-over"));
    for (const i of [0, 1]) {
      await h.page.click(".x7-home");
      assert.equal(await covered(), true, "Home lies over the windows");
      await h.page.click(".x7-ov");
      await h.page.locator(".x7-winm [data-act=ov-go]").nth(i).click();
      assert.equal(await covered(), false, "the window is on screen");
      assert.equal(await menus(h), 0);
    }
  }));
