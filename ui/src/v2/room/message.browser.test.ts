// A message's menu on a computer by right click and on a phone by a long press: only what the person may do is offered, and the phone menu stays inside the window.
// @reads /ui/src/v2/room/index.ts
// @reads /ui/src/v2/files/press.ts
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import type { Opened } from "../harness/browser.ts";

test.after(closeBrowser);

interface Point {
  x: number;
  y: number;
}

const at = (s: Opened, sel: string, scroll = true): Promise<Point> =>
  s.page.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) throw new Error("missing " + ${JSON.stringify(sel)});
    ${scroll ? "e.scrollIntoView({ block: \"center\", inline: \"nearest\" });" : ""}
    const r = e.getBoundingClientRect();
    return { x: r.left + Math.min(40, r.width / 2), y: r.top + Math.min(20, r.height / 2) };
  })()`);

const labels = (s: Opened): Promise<string[]> =>
  s.page.evaluate(() => [...document.querySelectorAll(".rm-mmenu .opt")].map((b) => b.textContent ?? ""));

const rightClick = async (s: Opened, sel: string): Promise<boolean> => {
  const p = await at(s, sel);
  return s.page.evaluate(
    ({ sel, x, y }) => {
      const e = document.querySelector(sel);
      if (!e) throw new Error("missing " + sel);
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y });
      return !e.dispatchEvent(ev);
    },
    { sel, x: p.x, y: p.y },
  );
};

const touchDown = async (s: Opened, sel: string, pointerType = "touch"): Promise<Point> => {
  const p = await at(s, sel, false);
  await s.page.evaluate(
    ({ sel, x, y, pointerType }) => {
      const e = document.querySelector(sel);
      if (!e) throw new Error("missing " + sel);
      e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType, clientX: x, clientY: y }));
    },
    { sel, x: p.x, y: p.y, pointerType },
  );
  return p;
};

test("right click on a message opens only the actions that person may take", async () => {
  const s = await openSurface("room", { size: { width: 900, height: 760 } });
  await s.waitFor(".rm-head .rm-thread");
  await s.waitFor(".msg.mine[data-mk] .bub");
  assert.equal(await rightClick(s, ".msg.mine[data-mk] .bub"), true, "the browser menu is replaced");
  await s.waitFor(".rm-mmenu");
  const own = await labels(s);
  for (const word of ["Edit", "Forward", "Pin", "Make a task", "Copy link", "Delete"]) assert.ok(own.includes(word), word + " on my own message");
  await s.page.keyboard.press("Escape");
  await s.page.waitForFunction(() => document.querySelectorAll(".rm-mmenu").length === 0);
  assert.equal(await rightClick(s, ".msg:not(.mine)[data-mk] .md"), true);
  await s.page.waitForFunction(() => {
    const opts = [...document.querySelectorAll(".rm-mmenu .opt")].map((b) => b.textContent ?? "");
    return opts.includes("Forward") && !opts.includes("Edit");
  });
  const other = await labels(s);
  assert.equal(other.includes("Edit"), false);
  assert.equal(other.includes("Delete"), false);
  assert.ok(other.includes("Forward"));
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a phone long press opens the message menu inside the screen, and lifting the finger does not click through", async () => {
  const s = await openSurface("room", { size: { width: 420, height: 860 }, touch: true });
  await s.waitFor(".rm-head .rm-thread");
  await s.waitFor(".msg.mine[data-mk] .bub");
  await touchDown(s, ".msg.mine[data-mk] .bub");
  await s.advance(600);
  await s.waitFor(".rm-mmenu");
  const seen = await s.page.evaluate(() => {
    const m = document.querySelector(".rm-mmenu");
    if (!m) return null;
    const r = m.getBoundingClientRect();
    return {
      l: r.left,
      t: r.top,
      r: r.right,
      b: r.bottom,
      w: window.innerWidth,
      h: window.innerHeight,
      opts: [...m.querySelectorAll(".opt")].map((b) => b.textContent ?? ""),
      scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  assert.ok(seen, "menu shown");
  assert.ok(seen.l >= -0.75 && seen.t >= -0.75 && seen.r <= seen.w + 0.75 && seen.b <= seen.h + 0.75, JSON.stringify(seen));
  assert.ok(seen.opts.includes("Edit") && seen.opts.includes("Delete"), "own actions offered");
  assert.ok(seen.scrollX <= 0, "no sideways scroll");
  await s.page.evaluate(() => {
    const e = document.querySelector(".msg.mine[data-mk] .bub");
    if (!e) throw new Error("missing bubble");
    e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
    e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  assert.equal(await s.count(".rm-mmenu"), 1, "the click after a hold is swallowed");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a short tap, a moving finger and a mouse press never open the phone menu", async () => {
  const s = await openSurface("room", { size: { width: 420, height: 860 }, touch: true });
  await s.waitFor(".rm-head .rm-thread");
  await s.waitFor(".msg.mine[data-mk] .bub");
  const sel = ".msg.mine[data-mk] .bub";
  const p = await touchDown(s, sel);
  await s.advance(100);
  await s.page.evaluate(({ sel, x, y }) => {
    const e = document.querySelector(sel);
    e?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", clientX: x, clientY: y }));
  }, { sel, x: p.x, y: p.y });
  await s.advance(600);
  assert.equal(await s.count(".rm-mmenu"), 0, "short tap");
  await touchDown(s, sel);
  await s.page.evaluate(({ sel, x, y }) => {
    const e = document.querySelector(sel);
    e?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "touch", clientX: x, clientY: y + 30 }));
  }, { sel, x: p.x, y: p.y });
  await s.advance(600);
  assert.equal(await s.count(".rm-mmenu"), 0, "moving finger");
  await touchDown(s, sel, "mouse");
  await s.advance(600);
  assert.equal(await s.count(".rm-mmenu"), 0, "mouse press");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a phone long press opens the menu from an icon inside a message and the browser does not select its words", async () => {
  const s = await openSurface("room", { size: { width: 420, height: 860 }, touch: true });
  await s.waitFor(".rm-head .rm-thread");
  await s.waitFor(".msg.mine[data-mk] .bub");
  const info = await s.page.evaluate(() => {
    const m = document.querySelector(".msg.mine[data-mk]");
    if (!m) return null;
    const cs = getComputedStyle(m);
    return {
      select: cs.userSelect,
      webkitSelect: cs.getPropertyValue("-webkit-user-select"),
      icons: m.querySelectorAll("svg.i").length,
    };
  });
  assert.ok(info, "message found");
  assert.ok(info.icons > 0, "message has an icon");
  assert.equal(info.select, "none");
  assert.equal(info.webkitSelect, "none");
  await touchDown(s, ".msg.mine[data-mk] svg.i");
  await s.advance(600);
  await s.waitFor(".rm-mmenu");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
