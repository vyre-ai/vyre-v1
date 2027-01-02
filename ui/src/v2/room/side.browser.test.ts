// The side opens and closes in one movement: chat and side move together over the same half second, rows keep one width,
// the header and the three dots (where the side is opened from) stay under the pointer, the reader keeps their place, and a project room keeps chat and composer
// clear of the side.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { boxOf, boxesNear, near, open, PRESS_SIDE, settled, sameEase } from "./tests/side-kit.ts";

test.after(closeBrowser);

test("the side opens and closes in one movement, rows keep one width, and each row is shown once", { timeout: 60_000 }, async () => {
  const s = await open();
  const srcWidth = await s.page.evaluate(() => document.querySelector<HTMLElement>(".v2 .wr-item")!.offsetWidth);
  const area = (await boxOf(s, ".v2 .rm"))!;
  const headBefore = (await boxOf(s, ".v2 .rm-head"))!;
  const toggleBefore = (await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!;
  const opened = await s.page.evaluate(() => {
    document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
    document.querySelector<HTMLElement>('.v2 .rm-chat [data-act="work-side"]')!.click();
    const side = document.querySelector<HTMLElement>(".v2 .wr-side");
    const head = document.querySelector<HTMLElement>(".v2 .rm-head")!;
    const toggle = document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!;
    const room = document.querySelector<HTMLElement>(".v2 .rm")!;
    const sc = document.querySelector<HTMLElement>("#rm-scroll")!;
    const copies = Array.from(document.querySelectorAll<HTMLElement>(".wr-flight .wr-item"));
    const box = copies[0]?.closest<HTMLElement>(".wr-flight") ?? null;
    const dest = document.querySelector<HTMLElement>(".v2 .wr-side .wr-item, .v2 .wr-side .wr-line");
    const sideAnim = side?.getAnimations().find((a) => a.playState === "running") as CSSAnimation | undefined;
    const eff = sideAnim?.effect as KeyframeEffect | null;
    const trans = sc.getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === "margin-right");
    const rect = (e: Element | null): { left: number; top: number; right: number; bottom: number; width: number; height: number } | null => {
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const layout = (e: Element | null) => {
      const r = rect(e);
      if (!r || !e) return null;
      const t = getComputedStyle(e).transform;
      let x = 0;
      let y = 0;
      if (t !== "none") {
        const m = /^matrix\(([^)]+)\)$/.exec(t);
        if (m) {
          const p = m[1]!.split(",").map(Number);
          x = p[4] ?? 0;
          y = p[5] ?? 0;
        }
      }
      return { ...r, left: r.left - x, top: r.top - y, right: r.right - x, bottom: r.bottom - y };
    };
    const scStart = sc.getBoundingClientRect().width;
    let scMid = scStart;
    if (trans) {
      trans.pause();
      trans.currentTime = 250;
      scMid = sc.getBoundingClientRect().width;
      trans.play();
    }
    let boxMid = box?.offsetWidth ?? 0;
    const move = copies[0]?.getAnimations()[0];
    if (move) {
      move.pause();
      move.currentTime = 250;
      boxMid = box?.offsetWidth ?? 0;
      move.play();
    }
    return {
      side: layout(side),
      head: rect(head),
      toggle: rect(toggle),
      room: rect(room),
      expanded: toggle.getAttribute("aria-expanded"),
      panels: document.querySelectorAll(".v2 .rm-chat").length,
      sideAnim: sideAnim ? { duration: eff?.getComputedTiming().duration ?? 0, easing: side ? getComputedStyle(side).animationTimingFunction : "", name: sideAnim.animationName ?? "", frames: eff?.getKeyframes().map((k) => String(k["transform"] ?? "")) ?? [] } : null,
      chat: trans ? { duration: trans.effect?.getComputedTiming().duration ?? 0, easing: getComputedStyle(sc).transitionTimingFunction, start: scStart, mid: scMid } : null,
      copies: copies.map((c) => ({
        words: c.textContent ?? "",
        frames: c.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => String(k["transform"] ?? ""))),
      })),
      boxWidth: box?.offsetWidth ?? 0,
      boxMid,
      destWidth: dest?.offsetWidth ?? 0,
      boxAnims: box?.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => String(k["width"] ?? ""))) ?? [],
      home: Array.from(document.querySelectorAll<HTMLElement>(".v2 .wr-item"))
        .filter((e) => !e.closest(".wr-flight") && !e.closest(".wr-leave"))
        .map((e) => (e.closest(".wr-side") ? "side" : "chat")),
    };
  });
  assert.notEqual(opened.side, null, "the side stands");
  const side = opened.side!;
  assert.equal(near(side.width, area.width * 0.56, 2), true, `the side is 56% wide: ${side.width} of ${area.width}`);
  assert.equal(near(side.left, area.left + area.width * 0.44, 2), true, "the side sits at the right of the chat");
  assert.equal(near(side.right, area.right, 2), true, "the side reaches the right edge");
  assert.equal(near(side.top, headBefore.bottom, 1.5), true, "the side starts under the head");
  assert.equal(near(side.bottom, area.bottom, 2), true, "the side reaches the bottom");
  boxesNear(opened.head!, headBefore);
  boxesNear(opened.toggle!, toggleBefore);
  assert.equal(opened.expanded, "false", "the three dots say their panel is shut");
  assert.equal(opened.panels, 0, "the panel is gone, not left over the side");
  assert.equal(opened.home.length, 1, "one real row, in the side");
  assert.deepEqual(opened.home, ["side"]);
  assert.equal(opened.copies.length, 1, "the row goes over as one copy");
  assert.match(opened.copies[0]!.words, /Reading Harbor/);
  assert.equal(opened.copies[0]!.frames.some((f) => f.startsWith("translate(")), true, "it only moves");
  assert.equal(opened.copies[0]!.frames.some((f) => /scale|matrix/.test(f)), false, "no word grows");
  assert.notEqual(opened.sideAnim, null, "the side answers the press at once with its own entrance");
  assert.equal(opened.sideAnim!.duration, 500, "the side slides in over half a second");
  assert.equal(sameEase(opened.sideAnim!.easing), true, `the side uses the drawing's ease: ${opened.sideAnim!.easing}`);
  assert.equal(opened.sideAnim!.frames.some((f) => /translateX\(100%\)/.test(f)), true, `the side slides in from the right: ${opened.sideAnim!.frames.join(" | ")}`);
  assert.notEqual(opened.chat, null, "the chat column moves with the side");
  assert.equal(opened.chat!.duration, 500, "the chat column moves over half a second");
  assert.equal(sameEase(opened.chat!.easing), true, `the chat uses the same ease: ${opened.chat!.easing}`);
  assert.equal(opened.chat!.mid > area.width * 0.44 + 20, true, `the chat is partway narrow mid-move: ${opened.chat!.mid}`);
  assert.equal(opened.chat!.mid < area.width - 20, true, `the chat is partway narrow mid-move: ${opened.chat!.mid}`);
  assert.equal(opened.copies[0]!.frames.length > 0, true);
  assert.equal(opened.destWidth > 0, true, "the row has a place in the side");
  assert.equal(Math.abs(opened.destWidth - srcWidth) > 10, true, `the chat and the side give the row different widths: ${srcWidth} vs ${opened.destWidth}`);
  assert.equal(near(opened.boxWidth, srcWidth, 1.5), true, `the copy keeps the width it left the chat with: ${opened.boxWidth} vs ${srcWidth}`);
  assert.equal(near(opened.boxMid, srcWidth, 1.5), true, `the copy keeps one width in the air: ${opened.boxMid} vs ${srcWidth}`);
  assert.equal(opened.boxAnims.every((w) => w === ""), true, `the row box never resizes: ${opened.boxAnims.join(", ")}`);
  await settled(s);
  assert.equal(await s.count(".wr-item"), 1, "after the move the row is still shown once");
  assert.equal(await s.count(".wr-side .wr-item"), 1, "and it is in the side");
  assert.equal(await s.count(".wr-flight"), 0);

  const closed = await s.page.evaluate(() => {
    const btn = document.querySelector<HTMLElement>('.v2 [data-act="work-close"]')!;
    btn.click();
    const ghost = document.querySelector<HTMLElement>(".wr-leave");
    const toggle = document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!;
    const head = document.querySelector<HTMLElement>(".v2 .rm-head")!;
    const sc = document.querySelector<HTMLElement>("#rm-scroll")!;
    const copies = Array.from(document.querySelectorAll<HTMLElement>(".wr-flight .wr-item"));
    const trans = sc.getAnimations().find((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === "margin-right");
    const rect = (e: Element | null): { left: number; top: number; right: number; bottom: number; width: number; height: number } | null => {
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const sStart = sc.getBoundingClientRect().width;
    let sMid = sStart;
    if (trans) {
      trans.pause();
      trans.currentTime = 250;
      sMid = sc.getBoundingClientRect().width;
      trans.play();
    }
    const ghostAnim = ghost?.getAnimations()[0] as Animation | undefined;
    const gEff = ghostAnim?.effect as KeyframeEffect | null;
    return {
      sides: document.querySelectorAll(".v2 .wr-side").length,
      ghost: ghost ? { anims: ghost.getAnimations().map((a) => a.playState), rows: ghost.querySelectorAll("[data-fly], .wr-item, .wr-line").length } : null,
      ghostAnim: ghostAnim ? { duration: gEff?.getComputedTiming().duration ?? 0, easing: gEff?.getTiming().easing ?? "", frames: gEff?.getKeyframes().map((k) => String(k["transform"] ?? "")) ?? [] } : null,
      chat: trans ? { duration: trans.effect?.getComputedTiming().duration ?? 0, easing: getComputedStyle(sc).transitionTimingFunction, start: sStart, mid: sMid } : null,
      toggle: rect(toggle),
      head: rect(head),
      copyWidth: document.querySelector<HTMLElement>(".wr-flight .wr-item")?.offsetWidth ?? 0,
      copies: copies.map((c) => ({
        words: c.textContent ?? "",
        frames: c.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => String(k["transform"] ?? ""))),
      })),
      home: Array.from(document.querySelectorAll<HTMLElement>(".v2 .wr-item"))
        .filter((e) => !e.closest(".wr-flight") && !e.closest(".wr-leave"))
        .map((e) => (e.closest(".wr-side") ? "side" : "chat")),
    };
  });
  assert.equal(closed.sides, 0, "the side is gone from the tree at once");
  assert.notEqual(closed.ghost, null, "its surface slides away instead of vanishing");
  assert.equal(closed.ghost!.anims.includes("running"), true, "the leaving surface moves");
  assert.equal(closed.ghost!.rows, 0, "the leaving surface brings no row back a second time");
  assert.equal(closed.ghostAnim!.duration, 500, "the old side slides away over half a second");
  assert.equal(sameEase(closed.ghostAnim!.easing), true, `the old side uses the same ease: ${closed.ghostAnim!.easing}`);
  assert.equal(closed.ghostAnim!.frames.some((f) => /translateX\(100%\)/.test(f)), true, `the old side slides out to the right: ${closed.ghostAnim!.frames.join(" | ")}`);
  assert.notEqual(closed.chat, null, "the chat column moves back with the side");
  assert.equal(closed.chat!.duration, 500, "the chat column moves back over half a second");
  assert.equal(sameEase(closed.chat!.easing), true, `the chat uses the same ease on close: ${closed.chat!.easing}`);
  assert.equal(closed.chat!.mid > area.width * 0.44 + 20, true, `the chat is partway wide mid-move: ${closed.chat!.mid}`);
  assert.equal(closed.chat!.mid < area.width - 20, true, `the chat is partway wide mid-move: ${closed.chat!.mid}`);
  boxesNear(closed.head!, headBefore);
  boxesNear(closed.toggle!, toggleBefore);
  assert.equal(closed.copies.length, 1, "the row flies back as one copy");
  assert.match(closed.copies[0]!.words, /Reading Harbor/);
  assert.equal(near(closed.copyWidth, opened.destWidth, 1.5), true, `the copy going back keeps the width it left the side with: ${closed.copyWidth} vs ${opened.destWidth}`);
  assert.equal(closed.copies[0]!.frames.some((f) => f.startsWith("translate(")), true);
  assert.equal(closed.copies[0]!.frames.some((f) => /scale|matrix/.test(f)), false);
  assert.equal(closed.home.length, 1, "one real row, back in the chat");
  assert.deepEqual(closed.home, ["chat"]);
  await settled(s);
  assert.equal(await s.count(".wr-item"), 1);
  assert.equal(await s.count(".wr-side"), 0);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("nothing moves under the pointer at 1440 x 790", { timeout: 60_000 }, async () => {
  const s = await open({ width: 1440, height: 790 });
  const headBefore = (await boxOf(s, ".v2 .rm-head"))!;
  const toggleBefore = (await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!;
  const under = () =>
    s.page.evaluate(() => {
      const b = document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit?.closest('[data-act="cmopen"]');
    });
  assert.equal(await under(), true, "the button is under the pointer before");
  for (const act of ["work-side", "work-close"]) {
    await s.page.evaluate(act === "work-side" ? PRESS_SIDE : `document.querySelector('.v2 [data-act="${act}"]').click()`);
    assert.equal(await under(), true, `the button is under the pointer while ${act} answers`);
    boxesNear((await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!, toggleBefore);
    boxesNear((await boxOf(s, ".v2 .rm-head"))!, headBefore);
    await settled(s);
    assert.equal(await under(), true, `the button is under the pointer after ${act}`);
    boxesNear((await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!, toggleBefore);
    boxesNear((await boxOf(s, ".v2 .rm-head"))!, headBefore);
  }
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the side opens under the head and slides both ways at 390 x 844", { timeout: 60_000 }, async () => {
  const s = await open({ width: 390, height: 844 });
  const area = (await boxOf(s, ".v2 .rm"))!;
  const headBefore = (await boxOf(s, ".v2 .rm-head"))!;
  const toggleBefore = (await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!;
  assert.deepEqual(await s.page.evaluate(`(() => { ${PRESS_SIDE}; return [...document.querySelectorAll('.wr-flight')].length; })()`), 0, "a narrow screen has no flying copies");
  await settled(s);
  const side = (await boxOf(s, ".v2 .wr-side"))!;
  assert.equal(near(side.left, area.left, 2), true);
  assert.equal(near(side.right, area.right, 2), true);
  assert.equal(near(side.top, headBefore.bottom, 1.5), true, "the head stays on top");
  assert.equal(near(side.bottom, area.bottom, 2), true);
  boxesNear((await boxOf(s, ".v2 .rm-head"))!, headBefore);
  boxesNear((await boxOf(s, '.v2 .rm-head [data-act="cmopen"]'))!, toggleBefore);
  assert.equal(await s.count(".wr-item"), 1);
  const leaving = await s.page.evaluate(() => {
    document.querySelector<HTMLElement>('.v2 [data-act="work-close"]')!.click();
    const ghost = document.querySelector<HTMLElement>(".wr-leave");
    const anim = ghost?.getAnimations()[0] as Animation | undefined;
    const eff = anim?.effect as KeyframeEffect | null;
    return {
      sides: document.querySelectorAll(".v2 .wr-side").length,
      rows: ghost?.querySelectorAll("[data-fly], .wr-item, .wr-line").length ?? -1,
      duration: eff?.getComputedTiming().duration ?? 0,
      easing: eff?.getTiming().easing ?? "",
      frames: eff?.getKeyframes().map((k) => String(k["transform"] ?? "")) ?? [],
    };
  });
  assert.equal(leaving.sides, 0, "the sheet leaves the tree");
  assert.equal(leaving.rows, 0, "the leaving sheet brings no row back a second time");
  assert.equal(leaving.duration, 500, "the narrow sheet slides away over half a second");
  assert.equal(sameEase(leaving.easing), true, `the narrow sheet uses the drawing's ease: ${leaving.easing}`);
  assert.equal(leaving.frames.some((f) => /translateY\(100%\)/.test(f)), true, `the narrow sheet slides down: ${leaving.frames.join(" | ")}`);
  await settled(s);
  assert.equal(await s.count(".wr-side"), 0);
  assert.equal(await s.count(".wr-item"), 1);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the side never covers the chat or the message box in a project room", { timeout: 60_000 }, async () => {
  const s = await openSurface("room", { id: "web", size: { width: 1440, height: 900 }, motion: true });
  await s.page.waitForSelector(".v2 .rm-side");
  const before = (await boxOf(s, ".v2 .rm"))!;
  await s.page.evaluate(PRESS_SIDE);
  await settled(s);
  const got = await s.page.evaluate(() => {
    const rect = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const hits = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inside: !!hit && (hit === el || el.contains(hit)), right: r.right };
    };
    return {
      room: rect(".v2 .rm"),
      list: rect(".v2 .rm-side"),
      scroll: rect(".v2 #rm-scroll"),
      foot: rect(".v2 .rm-foot"),
      side: rect(".v2 .wr-side"),
      picker: hits(".v2 .rm-comp .ai-btn"),
      send: hits(".v2 .rm-comp .send"),
    };
  });
  assert.notEqual(got.side, null, "the side stands");
  assert.notEqual(got.list, null, "the project thread list stands");
  const room = got.room!;
  const side = got.side!;
  const scroll = got.scroll!;
  const foot = got.foot!;
  assert.equal(near(room.width, before.width, 1.5), true, "the room keeps its width");
  assert.equal(near(side.right, room.right, 2), true, "the side reaches the right edge");
  assert.equal(near(side.width, (room.width - 268) * 0.56, 2), true, `the side is 56% of the chat column: ${side.width}`);
  assert.equal(side.left >= got.list!.right - 1.5, true, `the side starts after the thread list: ${side.left} vs ${got.list!.right}`);
  assert.equal(scroll.right <= side.left + 1.5, true, `the chat is not under the side: ${scroll.right} vs ${side.left}`);
  assert.equal(foot.right <= side.left + 1.5, true, `the message box is not under the side: ${foot.right} vs ${side.left}`);
  assert.equal(got.picker?.inside, true, "the model picker stays clickable");
  assert.equal(got.send?.inside, true, "Send stays clickable");
  assert.deepEqual(s.errors(), []);
  await s.close();
});

