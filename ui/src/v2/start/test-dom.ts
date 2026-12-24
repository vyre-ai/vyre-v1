// A small stand-in for an element, enough to run a string-drawn surface headless: it keeps innerHTML, classes, attributes and listeners,
// finds a pressable thing in the drawn HTML by its words, and sends the click, input or key to the listeners as a browser would.
// Not product code (test-*.ts is outside the typecheck).
import type { SurfaceCtx } from "../surface.ts";

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#96;/g, "`").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

export interface FakeEl {
  innerHTML: string;
  scrollTop: number;
  dataset: Record<string, string>;
  classList: { add(...c: string[]): void; remove(...c: string[]): void; toggle(c: string, on?: boolean): void; contains(c: string): boolean };
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  addEventListener(t: string, f: (e: unknown) => void, o?: { signal?: AbortSignal }): void;
  contains(x: unknown): boolean;
  closest(sel: string): unknown;
  querySelector(sel: string): unknown;
  querySelectorAll(sel: string): unknown[];
  getBoundingClientRect(): { width: number; height: number; top: number; left: number };
  _l: Record<string, ((e: unknown) => void)[]>;
}

export function fakeEl(): FakeEl {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const el: FakeEl = {
    innerHTML: "",
    scrollTop: 0,
    dataset: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => void attrs.set(k, v),
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    addEventListener(t, f, o) {
      (el._l[t] ||= []).push(f);
      o?.signal?.addEventListener("abort", () => { el._l[t] = (el._l[t] || []).filter((x) => x !== f); });
    },
    contains: () => true,
    closest: () => null,
    // as a browser does: an empty selector is not "nothing found", it throws and stops whatever came after it
    querySelector: (sel) => { if (sel === "") throw new SyntaxError("querySelector: the selector is empty"); return null; },
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 720, height: 800, top: 0, left: 0 }),
    _l: {},
  };
  return el;
}

/** A pressable thing found in the drawn HTML: its attributes as a dataset, its words, and a closest() that answers for it. */
export interface Found { dataset: Record<string, string>; textContent: string; tag: string; value: string; closest(sel: string): Found | null; [k: string]: unknown }

function parseTag(open: string, inner: string): Found {
  const dataset: Record<string, string> = {};
  let value = "";
  for (const m of open.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)) {
    const k = m[1]!;
    if (k.startsWith("data-")) dataset[camel(k.slice(5))] = decode(m[2]!);
    if (k === "value") value = decode(m[2]!);
  }
  const f: Found = {
    dataset, tag: /^<(\w+)/.exec(open)?.[1] ?? "", value,
    textContent: decode(inner.replace(/<[^>]*>/g, "")).trim(),
    closest(sel: string) {
      if (sel.includes("data-a") && dataset.a !== undefined) return f;
      if (sel.includes("data-in") && dataset.in !== undefined) return f;
      return null;
    },
  };
  return f;
}

/** Every button and input drawn right now. */
export function pressables(el: FakeEl): Found[] {
  const out: Found[] = [];
  for (const m of el.innerHTML.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) out.push(parseTag("<button" + m[1] + ">", m[2]!));
  for (const m of el.innerHTML.matchAll(/<input\b([^>]*)>/g)) out.push(parseTag("<input" + m[1] + ">", ""));
  return out;
}

/** The plain words on the screen. */
export const words = (el: FakeEl): string => decode(el.innerHTML.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const fire = (el: FakeEl, type: string, e: unknown) => { for (const f of [...(el._l[type] || [])]) f(e); };

/** Press the thing with these words (or this data-a). Throws when nothing matches, so a test says what was missing. */
export function press(el: FakeEl, what: string, nth = 0): Found {
  const all = pressables(el).filter((b) => b.dataset.a !== undefined);
  const hit = all.filter((b) => b.textContent === what || b.dataset.a === what || b.dataset.title === what || (b.dataset.v === what));
  const b = hit[nth];
  if (!b) throw new Error(`nothing to press for "${what}"; pressable: ${all.map((x) => x.textContent || x.dataset.a).join(" | ")}`);
  fire(el, "click", { target: b });
  return b;
}

/** Type into the input with this data-in. */
export function type(el: FakeEl, key: string, text: string): void {
  const i = pressables(el).find((b) => b.dataset.in === key || b.dataset.k === key);
  if (!i) throw new Error(`no input ${key}`);
  fire(el, "input", { target: { dataset: i.dataset, value: text, selectionStart: text.length, setSelectionRange() {}, focus() {}, closest: () => null } });
}

export const flush = () => new Promise<void>((r) => setImmediate(r));

/** A data door that answers from a table of queries, and keeps what was done. */
export function fakeCtx(answers: Record<string, unknown>, extra: Partial<SurfaceCtx> = {}) {
  const acts: { a: string; input: unknown }[] = [];
  const actions: unknown[] = [];
  const opens: unknown[] = [];
  const ctx = {
    view: "settings",
    theme: "light",
    start: ["still"],
    data: {
      get: async (q: string, input?: unknown) => {
        const v = answers[q];
        return typeof v === "function" ? (v as (i: unknown) => unknown)(input) : structuredClone(v);
      },
      watch: () => () => {},
      act: async (a: string, input?: unknown) => { acts.push({ a, input }); return undefined; },
    },
    clock: { now: () => Date.UTC(2026, 11, 17, 7, 20), after: () => () => {} },
    onAction: (a) => void actions.push(a),
    onOpen: (o) => void opens.push(o),
    ...extra,
  } as SurfaceCtx;
  return { ctx, acts, actions, opens };
}

/** A clock that moves only when told: `advance(ms)` runs what is due, in order. */
export function manualClock(start = Date.UTC(2026, 11, 17, 7, 20)) {
  let t = start;
  let n = 0;
  const q: { at: number; n: number; fn: () => void }[] = [];
  return {
    now: () => t,
    after(ms: number, fn: () => void) { const e = { at: t + ms, n: n++, fn }; q.push(e); return () => { const i = q.indexOf(e); if (i >= 0) q.splice(i, 1); }; },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.n - b.n);
        const e = q[0];
        if (!e || e.at > end) break;
        q.shift(); t = e.at; e.fn();
      }
      t = end;
    },
  };
}
