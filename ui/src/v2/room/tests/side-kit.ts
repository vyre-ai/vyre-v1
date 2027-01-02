// Shared browser helpers for the side panel tests.
import assert from "node:assert/strict";
import { openSurface } from "../../harness/browser.ts";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const near = (a: number, b: number, by = 1.5): boolean => Math.abs(a - b) <= by;
export const boxesNear = (a: Box, b: Box, by = 1.5): void => {
  for (const k of ["left", "top", "right", "bottom", "width", "height"] as const) assert.equal(near(a[k], b[k], by), true, `${k} stays: ${a[k]} vs ${b[k]}`);
};
export const sameEase = (easing: string): boolean => easing.replace(/\s+/g, "") === "cubic-bezier(0.32,0.72,0,1)";

/** Opens the work side as a person does, in one go inside the page: the chat's three dots, then "Work in this chat". */
export const PRESS_SIDE = `(() => { document.querySelector('.v2 .rm-head [data-act="cmopen"]').click(); document.querySelector('.v2 .rm-chat [data-act="work-side"]').click(); })()`;

export const boxOf = (s: Awaited<ReturnType<typeof openSurface>>, sel: string): Promise<Box | null> =>
  s.page.evaluate((q) => {
    const el = document.querySelector<HTMLElement>(q);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }, sel);

export const open = async (opts: { width?: number; height?: number; motion?: boolean } = {}) => {
  const s = await openSurface("room", { view: "room", id: "c:list", size: { width: opts.width ?? 1440, height: opts.height ?? 900 }, motion: opts.motion ?? true });
  await s.page.waitForSelector(".v2 .wr-line");
  // one helper row to carry between the chat and the side
  await s.page.evaluate(`(() => {
    const p = window.__v2.provider, get = p.get.bind(p), watch = p.watch.bind(p);
    const crew = { total: 1, done: 0, working: 1, needs: 0, members: [{ id: "h1", agent: "sage", title: "Read the contracts", state: "working", step: "Reading Harbor.pdf", chat: true }] };
    p.get = async (name, input) => (name === "room.crew" ? crew : get(name, input));
    p.watch = (name, input, on) => (name === "room.crew" ? (on(crew), () => {}) : watch(name, input, on));
  })()`);
  assert.equal(await reload(s, "c:replies"), true, "the other chat opened");
  await s.page.evaluate(`window.__v2.surface.update({ id: "c:list" })`);
  await s.page.waitForFunction(() => document.querySelectorAll(".v2 .wr-item").length >= 1, null, { timeout: 5000 });
  return s;
};

/** Moves to another chat and waits until its head says who it is. */
export const reload = async (s: Awaited<ReturnType<typeof openSurface>>, id: string): Promise<boolean> => {
  const was = await s.page.evaluate(() => document.querySelector(".v2 .rm-head")?.textContent ?? "");
  await s.page.evaluate((x) => {
    if (!window.__v2.surface) throw new Error("no surface");
    window.__v2.surface.update({ id: x });
  }, id);
  await s.page.waitForFunction((old) => (document.querySelector(".v2 .rm-head")?.textContent ?? "") !== old, was, { timeout: 5000 });
  return true;
};

export const settled = (s: Awaited<ReturnType<typeof openSurface>>) =>
  s.page.waitForFunction(
    () =>
      !document.querySelector(".wr-flight") &&
      !document.querySelector(".wr-leave") &&
      Array.from(document.querySelectorAll<HTMLElement>(".wr-side, .rm-scroll, .rm-foot, .rm-find")).every((el) => el.getAnimations().every((a) => a.playState !== "running")),
    null,
    { timeout: 3000 },
  );

interface Cdp {
  send(method: string, params?: object): Promise<{ metrics: Array<{ name: string; value: number }> }>;
  on(event: string, fn: (e: { value: Array<{ name: string; tts?: number }> }) => void): void;
  once(event: string, fn: () => void): void;
}
const session = (s: Awaited<ReturnType<typeof openSurface>>): Promise<Cdp> => {
  const page = s.page as unknown as { context(): { newCDPSession(p: unknown): Promise<Cdp> } };
  return page.context().newCDPSession(page);
};

/** The time the page itself worked while `run` ran, in ms. A busy machine stretches the clock, not this: the same idea as testkit/src/cpu-time.ts, for the browser. */
export const pageWork = async <T>(s: Awaited<ReturnType<typeof openSurface>>, run: () => Promise<T>): Promise<{ out: T; workMs: number }> => {
  const cdp = await session(s);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  const worked = async (): Promise<number> => {
    const m = (await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === "TaskDuration");
    assert.ok(m, "the browser says how long the page worked");
    return m.value * 1000;
  };
  const from = await worked();
  const out = await run();
  return { out, workMs: (await worked()) - from };
};

/**
 * The same, for the stretch `run` marks in the page itself: performance.mark("work-from") and performance.mark("work-to"). Where things on the page
 * keep moving, every frame is work, and `pageWork` also counts the frames drawn while the test's own messages are on their way; this does not.
 */
export const markedWork = async <T>(s: Awaited<ReturnType<typeof openSurface>>, run: () => Promise<T>): Promise<{ out: T; workMs: number }> => {
  const cdp = await session(s);
  const seen: Array<{ name: string; tts?: number }> = [];
  cdp.on("Tracing.dataCollected", (e) => seen.push(...e.value));
  await cdp.send("Tracing.start", { categories: "blink.user_timing", transferMode: "ReportEvents" });
  const out = await run();
  const done = new Promise<void>((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  await done;
  // tts: the page thread's own processor time, in microseconds
  const at = (name: string): number => {
    const t = seen.find((e) => e.name === name)?.tts;
    assert.ok(t !== undefined, `the browser says when ${name} was, in the page's own work`);
    return t;
  };
  return { out, workMs: (at("work-to") - at("work-from")) / 1000 };
};
