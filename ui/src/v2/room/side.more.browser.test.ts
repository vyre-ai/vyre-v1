// The chat keeps the reader's place while the side opens and closes, follows new words at the bottom, answers presses
// fast while three agents write, and opens quickly in a chat of 2,000 messages.
import assert from "node:assert/strict";
import test from "node:test";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { boxOf, markedWork, near, open, pageWork, PRESS_SIDE, reload, sameEase, settled } from "./tests/side-kit.ts";

test.after(closeBrowser);

test("the chat keeps the reader's place on open and close, and follows new words at the bottom", { timeout: 120_000 }, async () => {
  for (const motion of [false, true]) {
    const s = await openSurface("room", { view: "room", id: "c:list", size: { width: 1440, height: 900 }, motion });
    await s.page.waitForSelector(".v2 .wr-line");
    await s.page.evaluate(`(async () => {
      const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
      const base = await get("room.thread", { thread: "list" });
      const first = base.messages.find((m) => m.k === "m") ?? { k: "m", by: "mira", day: "Today", at: "09:00", text: "Hello." };
      const long = "This is a longer line, so the chat scrolls and every row changes height when the side narrows it. ";
      const messages = Array.from({ length: 80 }, (_, i) => ({ ...first, id: "long-" + i, seq: i, text: "Message " + (i + 1) + ": " + long.repeat(3) }));
      const { older, since, ...rest } = base;
      let current = { ...rest, messages };
      const watchers = [];
      window.__more = (text) => {
        current = { ...current, messages: [...current.messages, { ...first, id: "extra-" + current.messages.length, seq: current.messages.length, text }] };
        for (const on of watchers) on(current);
      };
      p.get = async (name, input) => (name === "room.thread" && input?.thread === "list" ? current : get(name, input));
      p.watch = (name, input, on) => {
        if (name !== "room.thread" || input?.thread !== "list") return watch(name, input, on);
        watchers.push(on);
        on(current);
        return () => { const i = watchers.indexOf(on); if (i >= 0) watchers.splice(i, 1); };
      };
    })()`);
    await reload(s, "c:replies");
    await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
    await s.page.waitForFunction(() => document.querySelectorAll(".v2 .msg").length >= 80, null, { timeout: 10_000 });
    const place = () =>
      s.page.evaluate(() => {
        const sc = document.querySelector<HTMLElement>("#rm-scroll")!;
        const msgs = document.querySelectorAll<HTMLElement>(".v2 .rm-conv .msg");
        const last = msgs[msgs.length - 1];
        const scR = sc.getBoundingClientRect();
        const lastR = last?.getBoundingClientRect();
        return { top: sc.scrollTop, left: sc.scrollHeight - sc.scrollTop - sc.clientHeight, max: sc.scrollHeight - sc.clientHeight, newest: !!lastR && lastR.bottom <= scR.bottom + 2 && lastR.top >= scR.top - 2 };
      });
    const start = await place();
    assert.equal(start.max > 2000, true, `the long chat scrolls: ${start.max}`);
    // middle of the chat stays in the middle through open and close
    await s.page.evaluate(() => { document.querySelector<HTMLElement>("#rm-scroll")!.scrollTop = 500; });
    await s.page.evaluate(PRESS_SIDE);
    await settled(s);
    const midOpen = await place();
    assert.equal(near(midOpen.top, 500, 2), true, `opening keeps the reader at 500: ${midOpen.top} (motion ${motion})`);
    await s.page.evaluate(`document.querySelector('.v2 [data-act="work-close"]').click()`);
    await settled(s);
    const midClose = await place();
    assert.equal(near(midClose.top, 500, 2), true, `closing puts the reader back at 500: ${midClose.top} (motion ${motion})`);
    // at the bottom the newest message stays in view when the side opens, and new words follow while it is open
    await s.page.evaluate(() => { const sc = document.querySelector<HTMLElement>("#rm-scroll")!; sc.scrollTop = sc.scrollHeight; });
    const bottom = await place();
    assert.equal(bottom.left < 2, true, `at the bottom before opening: ${bottom.left}`);
    await s.page.evaluate(PRESS_SIDE);
    await settled(s);
    const openAtEnd = await place();
    assert.equal(openAtEnd.left < 2, true, `the newest message stays in view when the side opens (motion ${motion}): ${openAtEnd.left}`);
    assert.equal(openAtEnd.newest, true, "the newest message is on screen");
    await s.page.evaluate(() => window.__more("still following"));
    await s.waitFor(".rm-conv >> text=still following");
    const afterSend = await place();
    assert.equal(afterSend.left < 2, true, `new words follow the reader while the side is open (motion ${motion}): ${afterSend.left}`);
    assert.equal(afterSend.newest, true, "the newest message is on screen while the side is open");
    await s.page.evaluate(`document.querySelector('.v2 [data-act="work-close"]').click()`);
    await settled(s);
    const closeAtEnd = await place();
    assert.equal(closeAtEnd.left < 2, true, `closing keeps the newest message in view (motion ${motion}): ${closeAtEnd.left}`);
    assert.deepEqual(s.errors(), []);
    await s.close();
  }
});

test("every press answers under 0.1 s while three agents write", { timeout: 60_000 }, async () => {
  const s = await open();
  // three agents write at once and keep writing while the buttons are pressed
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    let n = 0;
    const live = () => [
      { by: "mira", text: "Reviewing the note " + n },
      { by: "otto", text: "Checking the numbers " + n },
      { by: "sage", text: "Reading the file " + n },
    ];
    p.get = async (name, input) => (name === "room.live" ? live() : get(name, input));
    p.watch = (name, input, on) => {
      if (name !== "room.live") return watch(name, input, on);
      on(live());
      const timer = setInterval(() => { n++; on(live()); }, 16);
      return () => clearInterval(timer);
    };
  })()`);
  await reload(s, "c:replies");
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
  await s.page.waitForFunction(() => document.querySelectorAll(".v2 .wr-item").length >= 1, null, { timeout: 5000 });
  const times: number[] = [];
  // opening the side is two presses now (the three dots, then the row); each is held to the same time
  for (const act of ["cmopen", "work-side", "work-close", "cmopen", "work-side", "work-close"]) {
    const { out: ms, workMs } = await pageWork(s, () => s.page.evaluate((a) => {
      const b = document.querySelector<HTMLElement>(`.v2 [data-act="${a}"]`);
      if (!b) return -1;
      const shown = (): number => document.querySelectorAll(a === "cmopen" ? ".v2 .rm-chat" : ".v2 .wr-side").length;
      const before = shown();
      const t0 = performance.now();
      b.click();
      const after = shown();
      const t1 = performance.now();
      return before !== after ? t1 - t0 : -1;
    }, act));
    assert.equal(ms >= 0, true, `${act} answered the press`);
    assert.equal(ms < 1000, true, `${act} does not hang: ${Math.round(ms)} ms`);
    times.push(workMs);
    await settled(s);
  }
  assert.equal(Math.max(...times) < 100, true, `every press took under 0.1 s of work: ${times.map(Math.round).join(", ")} ms`);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("the side opens under 0.3 s in a chat of 2,000 messages", { timeout: 90_000 }, async () => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width: 1440, height: 900 }, motion: true });
  await s.page.waitForSelector(".v2 .wr-line");
  await s.page.evaluate(`(async () => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    const base = await get("room.thread", { thread: "list" });
    const first = base.messages.find((m) => m.k === "m") ?? { k: "m", by: "mira", day: "Today", at: "09:00", text: "Hello." };
    const messages = Array.from({ length: 2000 }, (_, i) => ({ ...first, id: "big-" + i, seq: i, text: "Message " + (i + 1) + ": " + first.text }));
    const { older, since, ...rest } = base;
    const big = { ...rest, messages };
    p.get = async (name, input) => (name === "room.thread" && input?.thread === "list" ? big : get(name, input));
    p.watch = (name, input, on) => (name === "room.thread" && input?.thread === "list" ? (on(big), () => {}) : watch(name, input, on));
  })()`);
  await reload(s, "c:replies");
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
  await s.page.waitForFunction(() => document.querySelectorAll(".v2 .msg").length >= 2000, null, { timeout: 30_000 });
  await s.click('.rm-head [data-act="cmopen"]');
  await s.waitFor('.rm-chat [data-act="work-side"]');
  const { out: ms, workMs } = await markedWork(s, () => s.page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const b = document.querySelector<HTMLElement>('.v2 [data-act="work-side"]')!;
        const t0 = performance.now();
        performance.mark("work-from");
        b.click();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            performance.mark("work-to");
            const side = document.querySelector<HTMLElement>(".v2 .wr-side");
            resolve(side ? performance.now() - t0 : 1e9);
          }),
        );
      }),
  ));
  assert.equal(await s.count(".wr-side"), 1);
  const area = (await boxOf(s, ".v2 .rm"))!;
  const side = (await boxOf(s, ".v2 .wr-side"))!;
  assert.equal(near(side.width, area.width * 0.56, 2), true, "the side is full size when it opens");
  assert.equal(workMs < 300, true, `the side opened with ${Math.round(workMs)} ms of work`);
  assert.equal(ms < 3000, true, `the side opens and does not hang: ${Math.round(ms)} ms`);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("opening and closing at the bottom keep the newest message in view on every frame", { timeout: 120_000 }, async () => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width: 1440, height: 900 }, motion: true });
  await s.page.waitForSelector(".v2 .wr-line");
  await s.page.evaluate(`(async () => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    const base = await get("room.thread", { thread: "list" });
    const first = base.messages.find((m) => m.k === "m") ?? { k: "m", by: "mira", day: "Today", at: "09:00", text: "Hello." };
    const long = "A longer line, so the chat scrolls and every row changes height when the side narrows it. ";
    const messages = Array.from({ length: 80 }, (_, i) => ({ ...first, id: "long-" + i, seq: i, text: "Message " + (i + 1) + ": " + long.repeat(6) }));
    const { older, since, ...rest } = base;
    const current = { ...rest, messages };
    p.get = async (name, input) => (name === "room.thread" && input?.thread === "list" ? current : get(name, input));
    p.watch = (name, input, on) => (name === "room.thread" && input?.thread === "list" ? (on(current), () => {}) : watch(name, input, on));
  })()`);
  await reload(s, "c:replies");
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
  await s.page.waitForFunction(() => document.querySelectorAll(".v2 .msg").length >= 80, null, { timeout: 10_000 });
  interface Frame { left: number; newest: boolean; width: number; }
  interface Run { samples: Frame[]; startMax: number; }
  const run = (act: string) =>
    s.page.evaluate((a) => new Promise<Run>((resolve) => {
      const sc = document.querySelector<HTMLElement>("#rm-scroll")!;
      if (a === "work-side") document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
      sc.scrollTop = sc.scrollHeight;
      requestAnimationFrame(() => {
        const samples: Frame[] = [];
        const startMax = sc.scrollHeight - sc.clientHeight;
        const t0 = performance.now();
        document.querySelector<HTMLElement>(`.v2 [data-act="${a}"]`)!.click();
        const tick = (): void => {
          const msgs = document.querySelectorAll<HTMLElement>(".v2 .rm-conv .msg");
          const last = msgs[msgs.length - 1];
          const scR = sc.getBoundingClientRect();
          const lastR = last?.getBoundingClientRect();
          samples.push({
            left: sc.scrollHeight - sc.scrollTop - sc.clientHeight,
            newest: !!lastR && lastR.bottom <= scR.bottom + 2 && lastR.top >= scR.top - 2,
            width: scR.width,
          });
          if (performance.now() - t0 < 700) requestAnimationFrame(tick);
          else resolve({ samples, startMax });
        };
        requestAnimationFrame(tick);
      });
    }), act);
  const openedRun = await run("work-side");
  const opened = openedRun.samples;
  await settled(s);
  assert.equal(openedRun.startMax > 2000, true, `the long chat scrolls before opening: ${openedRun.startMax}`);
  const openedWidths = opened.map((x) => x.width);
  assert.equal(Math.max(...openedWidths) - Math.min(...openedWidths) > 100, true, `the chat narrowed during the frames: ${openedWidths[0]} to ${openedWidths[openedWidths.length - 1]}`);
  assert.equal(opened.every((x) => x.left < 2), true, `the bottom stayed pinned on every frame of opening: worst gap ${Math.max(...opened.map((x) => x.left))}`);
  assert.equal(opened.every((x) => x.newest), true, "the newest message was on screen on every frame of opening");
  const closedRun = await run("work-close");
  const closed = closedRun.samples;
  await settled(s);
  const closedWidths = closed.map((x) => x.width);
  assert.equal(Math.max(...closedWidths) - Math.min(...closedWidths) > 100, true, `the chat widened during the frames of closing: ${closedWidths[0]} to ${closedWidths[closedWidths.length - 1]}`);
  assert.equal(closed.every((x) => x.left < 2), true, `the bottom stayed pinned on every frame of closing: worst gap ${Math.max(...closed.map((x) => x.left))}`);
  assert.deepEqual(s.errors(), []);
  await s.close();
});

test("a press during the slide carries on from where the side is, with no jump and no double side", { timeout: 90_000 }, async () => {
  const s = await open();
  const area = (await boxOf(s, ".v2 .rm"))!;
  const restLeft = area.left + area.width * 0.44;

  // closing 150 ms into opening: the leaving surface takes over where the side is at that moment
  const midOpen = await s.page.evaluate(
    () =>
      new Promise<{ before: { left: number; top: number; width: number }; after: { left: number; top: number; width: number }; sides: number; ghosts: number; running: boolean; fromRest: number }>((resolve) => {
        document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
        document.querySelector<HTMLElement>('.v2 .rm-chat [data-act="work-side"]')!.click();
        const check = (): void => {
          const side = document.querySelector<HTMLElement>(".v2 .wr-side");
          const anim = side?.getAnimations().find((a): a is CSSAnimation => a instanceof CSSAnimation && a.animationName === "wr-in");
          if (side && anim && typeof anim.currentTime === "number" && anim.currentTime >= 150) {
            const room = document.querySelector<HTMLElement>(".v2 .rm")!.getBoundingClientRect();
            const b = side.getBoundingClientRect();
            document.querySelector<HTMLElement>('.v2 [data-act="work-close"]')!.click();
            const ghost = document.querySelector<HTMLElement>(".wr-leave")!;
            const a = ghost.getBoundingClientRect();
            resolve({
              before: { left: b.left, top: b.top, width: b.width },
              after: { left: a.left, top: a.top, width: a.width },
              sides: document.querySelectorAll(".v2 .wr-side").length,
              ghosts: document.querySelectorAll(".wr-leave").length,
              running: ghost.getAnimations().some((x) => x.playState === "running"),
              fromRest: b.left - (room.left + room.width * 0.44),
            });
          } else requestAnimationFrame(check);
        };
        check();
      }),
  );
  assert.equal(midOpen.sides, 0, "the real side leaves the tree");
  assert.equal(midOpen.ghosts, 1, "one leaving surface stands");
  assert.equal(midOpen.running, true, "the leaving surface slides away");
  assert.equal(midOpen.fromRest > 20, true, `the press came mid-slide: ${midOpen.fromRest} px from rest`);
  assert.equal(Math.abs(midOpen.before.left - midOpen.after.left) <= 2, true, `the leaving surface starts where the side was: ${midOpen.before.left} vs ${midOpen.after.left}`);
  assert.equal(Math.abs(midOpen.before.top - midOpen.after.top) <= 1.5, true, `top stays: ${midOpen.before.top} vs ${midOpen.after.top}`);
  assert.equal(Math.abs(midOpen.before.width - midOpen.after.width) <= 1.5, true, `width stays: ${midOpen.before.width} vs ${midOpen.after.width}`);
  await settled(s);

  // two presses in one tick: the side never flashes from its resting place
  const dbl = await s.page.evaluate(() => {
    const room = document.querySelector<HTMLElement>(".v2 .rm")!.getBoundingClientRect();
    document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
    document.querySelector<HTMLElement>('.v2 .rm-chat [data-act="work-side"]')!.click();
    const side = document.querySelector<HTMLElement>(".v2 .wr-side")!.getBoundingClientRect();
    document.querySelector<HTMLElement>('.v2 [data-act="work-close"]')!.click();
    const ghostEl = document.querySelector<HTMLElement>(".wr-leave");
    const ghost = ghostEl!.getBoundingClientRect();
    return {
      right: room.right,
      sideLeft: side.left,
      ghostLeft: ghost.left,
      ghosts: document.querySelectorAll(".wr-leave").length,
      sides: document.querySelectorAll(".v2 .wr-side").length,
      running: !!ghostEl?.getAnimations().some((a) => a.playState === "running"),
    };
  });
  assert.equal(dbl.sides, 0, "no side stands after a double press");
  assert.equal(dbl.ghosts, 1, "one leaving surface only");
  assert.equal(dbl.running, true, "the leaving surface slides away");
  assert.equal(dbl.sideLeft >= dbl.right - 1.5, true, `the side never appeared at rest before closing: ${dbl.sideLeft} vs ${dbl.right}`);
  assert.equal(dbl.ghostLeft >= dbl.right - 1.5, true, `the leaving surface does not flash from rest: ${dbl.ghostLeft} vs ${dbl.right}`);
  await settled(s);

  // reopening 150 ms into a close: the old sliding side is gone and the new one starts where it was
  const reopen = await s.page.evaluate(async () => {
    const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
    const btn = (act: string): HTMLElement => document.querySelector<HTMLElement>(`.v2 [data-act="${act}"]`)!;
    const openSide = (): void => {
      document.querySelector<HTMLElement>('.v2 .rm-head [data-act="cmopen"]')!.click();
      document.querySelector<HTMLElement>('.v2 .rm-chat [data-act="work-side"]')!.click();
    };
    openSide();
    for (;;) {
      const side = document.querySelector<HTMLElement>(".v2 .wr-side");
      const anim = side?.getAnimations().find((a): a is CSSAnimation => a instanceof CSSAnimation && a.animationName === "wr-in");
      if (side && anim) {
        while (anim.playState === "running") await frame();
        break;
      }
      await frame();
    }
    btn("work-close").click();
    let ghost: HTMLElement | null = null;
    for (;;) {
      await frame();
      ghost = document.querySelector<HTMLElement>(".wr-leave");
      const anim = ghost?.getAnimations()[0];
      const t = anim?.currentTime;
      if (ghost && typeof t === "number" && t >= 150) break;
    }
    const g = ghost!.getBoundingClientRect();
    openSide();
    const side = document.querySelector<HTMLElement>(".v2 .wr-side")!;
    const r = side.getBoundingClientRect();
    const run = side.getAnimations().find((a) => a.playState === "running");
    return {
      ghosts: document.querySelectorAll(".wr-leave").length,
      sides: document.querySelectorAll(".v2 .wr-side").length,
      titles: document.querySelectorAll(".v2 .wr-title").length,
      ghostLeft: g.left,
      sideLeft: r.left,
      running: !!run,
      easing: run?.effect?.getTiming().easing ?? "",
      frames: (run?.effect as KeyframeEffect | null)?.getKeyframes().map((k) => String(k["transform"] ?? "")) ?? [],
    };
  });
  assert.equal(reopen.ghosts, 0, "the old sliding side is gone, not left beside the new one");
  assert.equal(reopen.sides, 1, "one side panel stands");
  assert.equal(reopen.titles, 1, "the side heading is shown once");
  assert.equal(reopen.running, true, "the side slides in again");
  assert.equal(reopen.ghostLeft < area.right - 20, true, `the reopen came while the old side was still sliding: ${reopen.ghostLeft}`);
  assert.equal(Math.abs(reopen.sideLeft - reopen.ghostLeft) <= 2, true, `the new side starts where the old one was: ${reopen.sideLeft} vs ${reopen.ghostLeft}`);
  assert.equal(sameEase(reopen.easing), true, `the continued slide keeps the drawing's ease: ${reopen.easing}`);
  assert.equal(reopen.frames.some((f) => f.startsWith("translate(")), true, `the continued slide moves: ${reopen.frames.join(" | ")}`);
  await settled(s);
  const endSide = (await boxOf(s, ".v2 .wr-side"))!;
  assert.equal(near(endSide.left, restLeft, 2), true, `the side settles at rest: ${endSide.left} vs ${restLeft}`);
  assert.equal(await s.count(".wr-leave"), 0, "no leaving surface remains");
  assert.equal(await s.count(".wr-side .wr-item"), 1, "the row is shown once in the side");
  assert.deepEqual(s.errors(), []);
  await s.close();
});
