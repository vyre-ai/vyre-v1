// Behaviour tests for a surface, in a real browser. The repository's node test runner has no DOM, and a surface is DOM, so a test opens the surface in headless Chromium on its sample
// (the same page shoot.mjs uses) and drives it:
//   const s = await openSurface("chat", { view: "home" });
//   await s.click(".send"); assert.match(await s.text(), /Sent/); assert.equal(s.calls().some(c => c.name === "chat.send"), true);
//   test.after(closeBrowser);   // once per test file
import type { CallEntry } from "../provider/types.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import { build } from "./build.ts";

interface PwPage {
  goto(url: string): Promise<unknown>;
  waitForFunction<A = undefined>(fn: (arg: A) => unknown, arg?: A, o?: { timeout?: number }): Promise<unknown>;
  waitForSelector(sel: string, o?: { timeout?: number }): Promise<unknown>;
  click(sel: string, o?: { timeout?: number }): Promise<void>;
  tap(sel: string): Promise<void>;
  fill(sel: string, text: string): Promise<void>;
  press(sel: string, key: string): Promise<void>;
  evaluate<T>(fn: (() => T) | string): Promise<T>;
  evaluate<T, A>(fn: (arg: A) => T, arg: A): Promise<T>;
  innerText(sel: string): Promise<string>;
  textContent(sel: string): Promise<string | null>;
  locator(sel: string): { count(): Promise<number> };
  on(ev: string, fn: (e: unknown) => void): void;
  waitForEvent(
    ev: "filechooser",
  ): Promise<{ setFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void> }>;
  close(): Promise<void>;
}
interface PwBrowser {
  newContext(o: object): Promise<{
    newPage(): Promise<PwPage>;
    route(match: RegExp, h: (r: { abort(): Promise<void>; continue(): Promise<void> }) => unknown): Promise<void>;
    close(): Promise<void>;
  }>;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** Words this device still has on their way to a chat whose number is not known yet. */
  waiting?: string;
  /** The chat those words are on their way to, when it is one you already have. */
  waitingThread?: string;
  view?: string;
  id?: string;
  theme?: "light" | "dark";
  start?: string[];
  size?: { width: number; height: number };
  /** The start of the test clock: epoch ms or an ISO date. Default: 17 Dec 2026, 09:00 UTC. The clock is frozen; `advance` moves it. */
  now?: number | string;
  /** "nomaps": a live Space that can answer nothing (every read null, every action refused, every stream unavailable). Default: the surface's sample. */
  data?: "sample" | "nomaps";
  /** Ask for a file at load, before any press, and keep the answer for `pickProbe`. */
  probePick?: boolean;
  /** A phone: a finger, nothing can be pointed at. */
  touch?: boolean;
  /** Let things move. Off by default: a test reads the page as it lands. */
  motion?: boolean;
}

export interface Opened {
  page: PwPage;
  /** Visible text of the surface (or of `sel` inside it). */
  text(sel?: string): Promise<string>;
  /** How many elements match. */
  count(sel: string): Promise<number>;
  click(sel: string): Promise<void>;
  fill(sel: string, text: string): Promise<void>;
  press(sel: string, key: string): Promise<void>;
  /** Wait for something to appear, e.g. after an action. */
  waitFor(sel: string): Promise<void>;
  /** Every get and act the surface made, oldest first. */
  calls(): Promise<CallEntry[]>;
  /** What the surface told the shell (onAction, onOpen). */
  events(): Promise<{ action?: SurfaceAction; open?: SurfaceTarget }[]>;
  /** Press `sel`; the file picker the surface opens is answered with this file. */
  chooseFile(sel: string, file: { name: string; text: string; type?: string }): Promise<void>;
  /** What the host answered to a file pick asked at load with no gesture (open with `probePick: true`): the refusal's words. */
  pickProbe(): Promise<string | null>;
  /** Move the surface's clock forward and run what falls due (a stream's frames, a ctx.later). */
  advance(ms: number): Promise<void>;
  /** The surface's clock now. */
  now(): Promise<number>;
  /** Talk to the surface the way the composer does. */
  say(text: string): Promise<boolean>;
  /** Page errors seen so far (a surface test should end by asserting there are none). */
  errors(): string[];
  close(): Promise<void>;
}

let browser: Promise<PwBrowser> | null = null;
let built: ReturnType<typeof build> | null = null;

/** Close the shared browser: call once per test file, in test.after. */
export async function closeBrowser(): Promise<void> {
  const b = browser;
  browser = null;
  if (b) await (await b).close();
}

export async function openSurface(mod: string, o: OpenOptions = {}): Promise<Opened> {
  built ??= build();
  const { html } = await built;
  browser ??= import("playwright-core").then(
    (pw) => pw.chromium.launch({ args: ["--no-sandbox"] }) as unknown as Promise<PwBrowser>,
  );
  const ctx = await (
    await browser
  ).newContext({
    viewport: o.size ?? { width: 1280, height: 800 },
    reducedMotion: o.motion ? "no-preference" : "reduce",
    colorScheme: o.theme ?? "light",
    ...(o.touch ? { hasTouch: true, isMobile: true } : {}),
  });
  // no network: the harness page is a file, and a surface that reaches out is a surface that does not go through ctx.data
  await ctx.route(/^(?!file:)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String((e as Error).message ?? e)));
  const q = new URLSearchParams({ mod, theme: o.theme ?? "light", clock: "frozen" });
  if (o.now !== undefined) q.set("now", String(o.now));
  if (o.data === "nomaps") q.set("data", "nomaps");
  if (o.probePick) q.set("probe", "pick");
  if (o.view) q.set("view", o.view);
  if (o.id) q.set("id", o.id);
  if (o.start?.length) q.set("start", o.start.join(","));
  if (o.waiting) q.set("waiting", o.waiting);
  if (o.waitingThread) q.set("waitingThread", o.waitingThread);
  await page.goto(`file://${html}?${q}`);
  await page.waitForFunction(() => (window as unknown as { __v2?: { ready: boolean } }).__v2?.ready === true, null, {
    timeout: 15000,
  });
  const failed = await page.evaluate(() => (window as unknown as { __v2: { error: string | null } }).__v2.error);
  if (failed) throw new Error(`surface ${mod} did not open: ${failed}`);
  const root = ".v2";
  return {
    page,
    text: (sel) => page.innerText(sel ? `${root} ${sel}` : root),
    count: (sel) => page.locator(`${root} ${sel}`).count(),
    click: (sel) => page.click(`${root} ${sel}`, { timeout: 5000 }),
    fill: (sel, text) => page.fill(`${root} ${sel}`, text),
    press: (sel, key) => page.press(`${root} ${sel}`, key),
    waitFor: async (sel) => void (await page.waitForSelector(`${root} ${sel}`, { timeout: 5000 })),
    calls: () =>
      page.evaluate(() => (window as unknown as { __v2: { provider: { calls(): never[] } } }).__v2.provider.calls()),
    events: () => page.evaluate(() => (window as unknown as { __v2: { events: never[] } }).__v2.events),
    chooseFile: async (sel, file) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.click(`${root} ${sel}`, { timeout: 5000 }),
      ]);
      await chooser.setFiles({ name: file.name, mimeType: file.type ?? "text/plain", buffer: Buffer.from(file.text) });
    },
    pickProbe: () => page.evaluate<string | null>("window.__v2.pickProbe"),
    advance: (ms) => page.evaluate<void>(`window.__v2.clock.advance(${Number(ms)})`),
    now: () => page.evaluate<number>("window.__v2.clock.now()"),
    say: (text) =>
      page.evaluate<boolean>(`window.__v2.surface.say ? window.__v2.surface.say(${JSON.stringify(text)}) : false`),
    errors: () => errors,
    close: () => ctx.close(),
  };
}
