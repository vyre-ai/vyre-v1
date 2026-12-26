// A stand-in for the host element and a mounted rig, shared by the goal surface tests. No browser: it records what the surface draws and carries the events it listens for.
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { createSampleProvider } from "../provider/sample.ts";
import type { DataProvider } from "../provider/types.ts";
import type { SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";
import { mount } from "./index.ts";
import { makeSample } from "./sample.ts";
import type { GoalSnap } from "./queries.ts";

type Handler = (e: unknown) => void;
export interface Fake {
  el: HTMLElement;
  html(): string;
  classes: Set<string>;
  attrs: Record<string, string>;
  fields: Record<string, { value: string; dataset: Record<string, string>; focus(): void; select(): void; setSelectionRange(): void; matches(s: string): boolean; closest(s: string): unknown }>;
  fire(type: string, e: unknown): void;
}

export function fakeEl(): Fake {
  const on = new Map<string, Set<Handler>>();
  const classes = new Set<string>();
  const attrs: Record<string, string> = {};
  const fields: Fake["fields"] = {};
  const el = {
    innerHTML: "",
    scrollTop: 0,
    isConnected: true,
    classList: { add: (...c: string[]) => c.forEach((x) => classes.add(x)), remove: (...c: string[]) => c.forEach((x) => classes.delete(x)) },
    setAttribute: (k: string, v: string) => void (attrs[k] = v),
    removeAttribute: (k: string) => void delete attrs[k],
    addEventListener: (t: string, f: Handler) => void (on.get(t) ?? on.set(t, new Set()).get(t)!).add(f),
    removeEventListener: (t: string, f: Handler) => void on.get(t)?.delete(f),
    contains: () => true,
    querySelector: (s: string) => fields[s] ?? null,
  };
  return { el: el as unknown as HTMLElement, html: () => el.innerHTML, classes, attrs, fields, fire: (t, e) => on.get(t)?.forEach((f) => f({ preventDefault: () => undefined, ...(e as object) })) };
}

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};

export interface Rig {
  f: Fake;
  data: DataProvider;
  opens: SurfaceTarget[];
  actions: SurfaceAction[];
  html(): string;
  press(ga: string, k?: string, more?: Record<string, string>): Promise<void>;
  unmount(): void;
  ctx: SurfaceCtx;
  surface: ReturnType<typeof mount>;
}

export async function rig(view: string, start: string[] = [], theme: "light" | "dark" = "light", data?: DataProvider, id = "calls"): Promise<Rig> {
  const f = fakeEl();
  const p = data ?? createSampleProvider(makeSample());
  const opens: SurfaceTarget[] = [];
  const actions: SurfaceAction[] = [];
  const clock = createTestClock();
  const ctx: SurfaceCtx = { now: clock.now, later: clock.later, view, id, theme, start: ["still", ...start], data: p, onAction: (a) => void actions.push(a), onOpen: (t) => void opens.push(t) };
  const surface = mount(f.el, ctx);
  await settle();
  const press = async (ga: string, k?: string, more: Record<string, string> = {}): Promise<void> => {
    const re = new RegExp(`<(?:button|a)[^>]*data-ga="${ga}"${k === undefined ? "" : `[^>]*data-k="${k}"`}[^>]*>`);
    const tag = re.exec(f.html());
    assert.ok(tag, `no pressable ${ga}${k === undefined ? "" : ` ${k}`} in the view`);
    const dataset: Record<string, string> = { ...more };
    for (const m of tag[0].matchAll(/data-([a-z]+)="([^"]*)"/g)) dataset[m[1]!] = m[2]!;
    const btn = { dataset, closest: () => btn };
    f.fire("click", { target: { closest: (s: string) => (s === "[data-ga]" ? btn : null) } });
    await settle();
  };
  return { f, data: p, opens, actions, html: () => f.html(), press, unmount: () => surface.unmount(), ctx, surface };
}

export const snapOf = async (r: Rig): Promise<GoalSnap> => (await r.data.get("goal.snap", { id: "calls" })) as GoalSnap;
