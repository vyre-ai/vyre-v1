// The page loads itself once more when a file it needs was lost while it opened, and says so when that does not help (load-again.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { bootScript } from "./boot.ts";
import { LOAD_AGAIN_LINE } from "./load-again.ts";

type Lost = { tagName: string; src?: string; rel?: string; href?: string };
const SCRIPT: Lost = { tagName: "SCRIPT", src: "https://a.example/_expo/index.js" };
const SHEET: Lost = { tagName: "LINK", rel: "stylesheet", href: "https://a.example/_expo/tokens.css" };

class Element {
  textContent = "";
  disabled = false;
  style = { cssText: "" };
  children: Element[] = [];
  onclick: (() => void) | null = null;
  gone = false;
  setAttribute(): void {}
  focus(): void {}
  appendChild(e: Element): void {
    this.children.push(e);
  }
  remove(): void {
    this.gone = true;
  }
}

/** One browser tab: every `page()` is a load of the page in it, and what the tab remembers stays. The time stands still until `pass`. */
function tab(o: { storage?: "blocked" } = {}) {
  const kept = new Map<string, string>();
  const server: { answers: number | null; files: number | null | "silent"; take: number } = {
    answers: 200,
    files: 200,
    take: 0,
  };
  const fresh: string[] = [];
  let reloads = 0;
  let stops = 0;
  const page = (pending: Array<Lost & { remove?: () => void }> = []) => {
    const on = new Map<string, Array<(e?: unknown) => void>>();
    const fire = (type: string, e?: unknown): void => (on.get(type) ?? []).forEach((f) => f(e));
    const body = new Element();
    // Safari builds no body while a stylesheet of the head has neither come nor failed, and none at all once the page was stopped
    let built: Element | null = pending.length ? null : body;
    for (const l of pending) l.remove = () => void pending.splice(pending.indexOf(l), 1);
    let now = 0;
    let left = false;
    let due: Array<{ at: number; f: () => void }> = [];
    const win = {
      performance: { mark() {}, now: () => 0 },
      location: { search: "", href: "https://a.example/", reload: () => void (reloads++, (left = true)) },
      URLSearchParams,
      AbortSignal: { timeout: (ms: number) => ms },
      stop: () => void stops++,
      navigator: {},
      fetch: async (url: string, how: { method?: string; cache?: string; signal?: number }) => {
        const says = how.method === "HEAD" ? server.answers : server.files;
        if (says === null) throw new TypeError("Failed to fetch");
        if (says === "silent") return new Promise<never>(() => {});
        if (how.method !== "HEAD" && server.take >= how.signal!) throw new Error("timed out");
        if (how.method !== "HEAD" && how.cache === "reload") fresh.push(url);
        return { status: says, arrayBuffer: async () => new ArrayBuffer(0) };
      },
      sessionStorage: {
        getItem: (k: string) => kept.get(k) ?? null,
        removeItem: (k: string) => void kept.delete(k),
        setItem: (k: string, v: string) => {
          if (o.storage === "blocked") throw new Error("blocked");
          kept.set(k, v);
        },
      },
      document: {
        documentElement: { style: { setProperty() {} }, setAttribute() {}, appendChild: () => void (built = body) },
        createElement: () => new Element(),
        querySelectorAll: () => [...pending],
        get body() {
          return built;
        },
      },
      addEventListener: (type: string, f: (e?: unknown) => void) => on.set(type, [...(on.get(type) ?? []), f]),
      setTimeout: (f: () => void, ms: number) => due.push({ at: now + ms, f }),
      clearTimeout: (n: number) => void (due[n - 1] = { at: Infinity, f() {} }),
    };
    new Function(...Object.keys(win), "window", bootScript())(...Object.values(win), win);
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };
    /** That many milliseconds go by, unless the page was left. */
    const pass = async (ms: number): Promise<void> => {
      const end = now + ms;
      for (; now <= end && !left; now += 100) {
        for (const d of due) if (d.at <= now) ((d.at = Infinity), d.f());
        await settle();
      }
    };
    const said = (): Element | undefined => body.children.find((e) => !e.gone);
    const press = async (): Promise<void> => {
      said()!.children[0]!.onclick!();
      await settle();
    };
    return { lose: (target: Lost) => fire("error", { target }), fire, pass, said, press };
  };
  return { page, server, fresh, reloads: () => reloads, stops: () => stops };
}

test("a script or a stylesheet lost while the page opens: the page loads once more, however many were lost", async () => {
  for (const what of [SCRIPT, SHEET]) {
    const t = tab();
    const p = t.page();
    p.lose(what);
    p.lose(SCRIPT);
    p.fire("load");
    assert.equal(p.said(), undefined, "it helps itself first");
    await p.pass(3000);
    assert.equal(t.reloads(), 1, what.tagName);
  }
});

test("a file that is really gone does not make the page go round: it says so, and Try again loads it again", async () => {
  const t = tab();
  const first = t.page();
  first.lose(SCRIPT);
  await first.pass(3000);
  const second = t.page();
  second.lose(SCRIPT);
  second.fire("load");
  await second.pass(30_000);
  assert.equal(t.reloads(), 1);
  assert.equal(second.said()?.textContent, LOAD_AGAIN_LINE);
  assert.equal(second.said()?.children[0]?.textContent, "Try again");
  await second.press();
  assert.equal(t.reloads(), 2);
  const third = t.page();
  third.lose(SCRIPT);
  await third.pass(3000);
  assert.equal(t.reloads(), 3, "after a press it may help itself once more");
});

test("while Vyre does not answer the page is not loaded into a dead network: it says so after ten seconds and opens by itself when Vyre is back", async () => {
  for (const answers of [null, 502]) {
    const t = tab();
    t.server.answers = answers;
    const p = t.page();
    p.lose(SCRIPT);
    p.fire("load");
    await p.pass(9000);
    assert.equal(p.said(), undefined);
    await p.pass(3000);
    assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
    await p.press();
    assert.equal(p.said()?.children[0]?.textContent, "Trying", "a press shows");
    await p.pass(1000);
    assert.equal(p.said()?.children[0]?.textContent, "Try again");
    assert.equal(t.reloads(), 0);
    t.server.answers = 200;
    await p.pass(3000);
    assert.equal(t.reloads(), 1);
  }
});

test("the lost files are fetched fresh before the page loads again, by itself and by a press: Safari remembers that they failed", async () => {
  const t = tab();
  const p = t.page();
  p.lose(SCRIPT);
  p.fire("load");
  p.lose(SHEET);
  t.server.files = 502;
  await p.pass(12_000);
  assert.equal(t.reloads(), 0, "the page answers but its files do not yet");
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
  t.fresh.length = 0;
  t.server.files = 200;
  await p.pass(3000);
  assert.equal(t.reloads(), 1);
  assert.deepEqual(t.fresh, [SCRIPT.src, SHEET.href]);
  const second = t.page();
  second.lose(SCRIPT);
  second.fire("load");
  t.fresh.length = 0;
  await second.press();
  assert.equal(t.reloads(), 2);
  assert.deepEqual(t.fresh, [SCRIPT.src]);
});

test("a file that Vyre no longer has does not hold the page back: the new page asks for the new one", async () => {
  const t = tab();
  t.server.files = 404;
  const p = t.page();
  p.lose(SCRIPT);
  await p.pass(3000);
  assert.equal(t.reloads(), 1);
});

test("nothing arrives and nothing fails: after twenty seconds it says so, a press loads again, and a slow page that does open takes the line away", async () => {
  const t = tab();
  const p = t.page();
  await p.pass(19_000);
  assert.equal(p.said(), undefined);
  await p.pass(2000);
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
  assert.equal(t.reloads(), 0, "a slow page is not stopped by itself");
  p.fire("load");
  assert.equal(p.said(), undefined);
  const q = t.page();
  await q.pass(21_000);
  await q.press();
  assert.equal(t.reloads(), 1);
  const fine = t.page();
  fine.fire("load");
  await fine.pass(60_000);
  assert.equal(fine.said(), undefined);
});

test("silent before the stylesheets came: Safari shows nothing while it waits for them, so they are given up, the line shows, and it opens by itself when Vyre is back", async () => {
  const t = tab();
  t.server.answers = null;
  const p = t.page([{ ...SHEET }]);
  await p.pass(19_000);
  assert.equal(t.stops(), 0);
  await p.pass(2000);
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
  assert.equal(t.stops(), 1, "what hangs holds every connection, so asking would never get through");
  p.fire("load");
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE, "stopping is not opening");
  t.server.answers = 200;
  await p.pass(4000);
  assert.deepEqual(t.fresh, [SHEET.href]);
  assert.equal(t.reloads(), 1);
});

test("a press gives up what hangs, so that asking gets through; the line stays when Vyre does not answer", async () => {
  const t = tab();
  t.server.answers = null;
  const p = t.page();
  await p.pass(21_000);
  await p.press();
  assert.equal(t.stops(), 1);
  p.fire("load");
  await p.pass(1000);
  assert.equal(p.said()?.children[0]?.textContent, "Try again");
  t.server.answers = 200;
  await p.press();
  assert.equal(t.reloads(), 1);
});

test("lost again within the minute while another file hangs, so the page never finishes: the line still comes after twenty seconds", async () => {
  for (const pending of [[], [{ ...SHEET }]]) {
    const t = tab();
    const first = t.page();
    first.lose(SCRIPT);
    await first.pass(3000);
    assert.equal(t.reloads(), 1);
    const p = t.page(pending);
    p.lose(SCRIPT);
    await p.pass(21_000);
    assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
    assert.equal(t.reloads(), 1);
    await p.press();
    assert.equal(t.reloads(), 2);
  }
});

test("no storage and a file that hangs: the line comes after twenty seconds", async () => {
  const p = tab({ storage: "blocked" }).page();
  p.lose(SCRIPT);
  await p.pass(21_000);
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
});

test("a slow connection: a big file may take half a minute to come again", async () => {
  const t = tab();
  t.server.take = 30_000;
  const p = t.page();
  p.lose(SCRIPT);
  await p.pass(3000);
  assert.equal(t.reloads(), 1);
});

test("no storage to remember that it tried: it does not load by itself, it says so", async () => {
  const t = tab({ storage: "blocked" });
  const p = t.page();
  p.lose(SCRIPT);
  p.fire("load");
  await p.pass(30_000);
  assert.equal(t.reloads(), 0);
  assert.equal(p.said()?.textContent, LOAD_AGAIN_LINE);
});

test("the app opened all the same: nothing is loaded again and nothing is said", async () => {
  const t = tab();
  t.server.answers = null;
  const p = t.page();
  p.lose(SCRIPT);
  await p.pass(12_000);
  p.fire("vyre:usable");
  assert.equal(p.said(), undefined);
  t.server.answers = 200;
  await p.pass(30_000);
  assert.equal(t.reloads(), 0);
});

test("it leaves the page alone: a picture, an error of the code, a part lost after the page opened", async () => {
  const t = tab();
  const p = t.page();
  p.lose({ tagName: "IMG", src: "https://a.example/x.png" });
  p.fire("error", { target: null, message: "x is not a function" });
  p.fire("load");
  p.lose(SCRIPT);
  await p.pass(30_000);
  assert.equal(t.reloads(), 0);
  assert.equal(p.said(), undefined);
});
