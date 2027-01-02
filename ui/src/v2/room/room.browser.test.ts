// The head and the composer measured in a real browser (ui/src/v2/harness/browser.ts): nothing overlaps at 300, 420, 560, 900 and 1280 px,
// the head is centred from 720 and left-aligned below, and what drops follows the one rule.
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

interface Box {
  l: number;
  r: number;
  w: number;
}
interface Seen {
  head: Box;
  faces: Box | null;
  mid: Box | null;
  right: Box | null;
  parts: Record<string, Box | null>;
  field: Box | null;
  lead: boolean;
  proj: string;
  scrollX: number;
}

const measure = (): Seen => {
  const box = (sel: string): Box | null => {
    const e = document.querySelector(sel);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { l: b.left, r: b.right, w: b.width };
  };
  const parts: Record<string, Box | null> = {};
  for (const k of ["rm-proj", "rm-thread", "rm-trend", "rm-state", "rm-num"]) parts[k] = box(".rm-head ." + k);
  return {
    head: box(".rm-head") as Box,
    faces: box(".rm-head > .faces"),
    mid: box(".rm-mid"),
    right: box(".rm-right"),
    parts,
    field: box(".rm-comp .field"),
    lead: !!document.querySelector(".rm-comp .lead .face"),
    proj: document.querySelector(".rm-proj")?.textContent ?? "",
    scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
};

const SLACK = 0.75;

for (const width of [300, 420, 560, 900, 1280]) {
  test("the room at " + width + " px: nothing overlaps, no sideways scroll", async () => {
    const s = await openSurface("room", { size: { width, height: 760 } });
    await s.waitFor(".rm-head .rm-thread");
    const m = await s.page.evaluate(measure);
    assert.ok(m.mid && m.faces && m.right, "three zones");
    assert.ok(m.faces.r <= m.mid.l + SLACK, "faces end before the middle begins");
    assert.ok(m.mid.r <= m.right.l + SLACK, "the middle ends before the right zone");
    assert.ok(m.mid.l >= m.head.l - SLACK && m.mid.r <= m.head.r + SLACK, "the middle stays inside the head");
    const order = ["rm-proj", "rm-thread", "rm-trend", "rm-state", "rm-num"].map((k) => m.parts[k]).filter((b): b is Box => b !== null);
    for (let i = 1; i < order.length; i++) assert.ok((order[i - 1] as Box).r <= (order[i] as Box).l + SLACK, "head parts are in a row, never over each other");
    assert.ok(m.scrollX <= 0, "no sideways scroll");
    assert.ok(m.field && m.field.w >= 100, "the composer's field keeps room for its placeholder: " + m.field?.w);
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
}

test("the head is centred from 720 px and left-aligned below, and drops its parts in the one order", async () => {
  const seen: Record<number, Seen> = {};
  for (const width of [420, 560, 900, 1280]) {
    const s = await openSurface("room", { size: { width, height: 760 } });
    await s.waitFor(".rm-head .rm-thread");
    seen[width] = await s.page.evaluate(measure);
    await s.close();
  }
  for (const w of [900, 1280]) {
    const m = seen[w] as Seen;
    const mid = m.mid as Box;
    assert.ok(Math.abs((mid.l + mid.r) / 2 - (m.head.l + m.head.r) / 2) <= 2, "centred at " + w);
    assert.ok(m.parts["rm-trend"] && m.parts["rm-state"] && m.parts["rm-num"], "everything shows at " + w);
  }
  for (const w of [420, 560]) {
    const m = seen[w] as Seen;
    assert.ok((m.mid as Box).l < m.head.w * 0.4, "left-aligned after the faces at " + w);
  }
  assert.equal((seen[560] as Seen).parts["rm-trend"], null);
  assert.equal((seen[560] as Seen).parts["rm-state"], null);
  assert.ok((seen[560] as Seen).parts["rm-num"], "the number is the last to go but one");
  assert.equal((seen[420] as Seen).parts["rm-num"], null);
  assert.equal((seen[420] as Seen).proj, "Calls", "the project's name shortens");
  assert.equal((seen[900] as Seen).proj, "Demo calls");
});

test("the composer shows who answers by their face at every width; the placeholder is whole", async () => {
  const wide = await openSurface("room", { size: { width: 900, height: 760 } });
  assert.equal((await wide.page.evaluate(measure)).lead, true);
  await wide.close();
  const narrow = await openSurface("room", { size: { width: 420, height: 760 } });
  assert.equal((await narrow.page.evaluate(measure)).lead, true);
  assert.match(await narrow.page.evaluate(() => (document.querySelector(".rm-comp .field") as HTMLTextAreaElement).placeholder), /^Message Mira$/);
  await narrow.close();
});

test("Escape closes a list opened from the message box, also when the press left the focus outside the chat", async () => {
  const s = await openSurface("room", { size: { width: 900, height: 760 } });
  await s.waitFor(".rm-comp .field");
  await s.page.evaluate(() => {
    (document.querySelector(".rm-comp .ai-btn") as HTMLElement).click();
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await s.waitFor(".rm-pop");
  await s.page.keyboard.press("Escape");
  assert.equal(await s.page.evaluate(() => document.querySelectorAll(".rm-pop").length), 0);
  await s.close();
});

test("no empty line under your own message: its hidden buttons share the line with the time", async () => {
  const s = await openSurface("room", { size: { width: 900, height: 760 } });
  await s.waitFor(".msg.mine .tm");
  const under = await s.page.evaluate(() => [...document.querySelectorAll(".msg.mine")].map((m) => m.getBoundingClientRect().bottom - (m.querySelector(".tm") as HTMLElement).getBoundingClientRect().bottom));
  assert.ok(under.length > 0 && under.every((px) => px <= 2), "space under my message: " + under.join(", "));
  await s.close();
});

/** The work side is opened from the panel of the chat's three dots. */
const openSide = async (s: Awaited<ReturnType<typeof openSurface>>): Promise<void> => {
  await s.click('.rm-head [data-act="cmopen"]');
  await s.click('.rm-chat [data-act="work-side"]');
};

test("in a window of the app no button of the chat head shows through the open side", async () => {
  for (const width of [420, 1280]) {
    const s = await openSurface("room", { size: { width, height: 800 } });
    const showing = (): Promise<boolean> => s.page.evaluate(() => [".rm-head .rm-right", ".rm-head .rm-thread"].some((q) => getComputedStyle(document.querySelector(q) as Element).visibility !== "hidden"));
    await s.page.evaluate(() => document.querySelector(".v2-room")!.parentElement!.classList.add("x7-roomv"));
    assert.equal(await showing(), true);
    await openSide(s);
    assert.equal(await showing(), false, `${width} px`);
    // the thread button stands at the left: it is either clear of the side or wholly under it
    await s.page.waitForFunction(() => document.querySelector(".wr-side")!.getAnimations().every((a) => a.playState !== "running"));
    const through = await s.page.evaluate(() => {
      const list = document.querySelector<HTMLElement>(".rm-head .rm-tlist")!;
      if (getComputedStyle(list).visibility === "hidden") return false;
      const b = list.getBoundingClientRect();
      const side = document.querySelector(".wr-side")!.getBoundingClientRect();
      if (b.right <= side.left || b.left >= side.right || b.bottom <= side.top || b.top >= side.bottom) return false;
      return !!document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest(".rm-tlist");
    });
    assert.equal(through, false, `the thread button shows through the side at ${width} px`);
    await s.close();
  }
});

test("in a window of the app the side's heading stands under the window's buttons, its cross away from theirs", async () => {
  const s = await openSurface("room", { size: { width: 1280, height: 800 } });
  await s.page.evaluate(() => document.querySelector(".v2-room")!.parentElement!.classList.add("x7-roomv"));
  await openSide(s);
  const seen = await s.page.evaluate(() => {
    const box = (q: string): DOMRect => document.querySelector(q)!.getBoundingClientRect();
    const side = box(".wr-side");
    const title = box(".wr-side .wr-heading");
    const close = box(".wr-side [data-act=work-close]");
    return { title: title.top - side.top, close: close.top - side.top, left: close.right <= title.left };
  });
  // the window's buttons take the top 52px of the card
  assert.ok(seen.title >= 52 && seen.close >= 52, JSON.stringify(seen));
  assert.equal(seen.left, true, "the side closes at the left, the window at the right");
  await s.close();
});

test("what is still missing in the side has no box around a line", async () => {
  const s = await openSurface("room", { size: { width: 1280, height: 800 } });
  await openSide(s);
  const seen = await s.page.evaluate(() => {
    const list = document.createElement("div");
    list.className = "wr-missing";
    list.innerHTML = '<ul><li class="wr-miss">Send the prices</li></ul>';
    document.querySelector(".wr-side")!.appendChild(list);
    const li = getComputedStyle(list.querySelector("li")!);
    return [li.borderTopWidth, li.paddingTop, li.paddingLeft];
  });
  assert.deepEqual(seen, ["0px", "0px", "0px"]);
  await s.close();
});
