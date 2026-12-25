// The registry: names, lazy loading (nothing loads until asked), one load per surface, a failed load tried again, and mount.
import test from "node:test";
import assert from "node:assert/strict";
import { createRegistry } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

const ctx = { view: "home", theme: "light" } as unknown as SurfaceCtx;
const surface = (): Surface => ({ update() {}, unmount() {} });

test("nothing loads until a surface is asked for, and it loads once", async () => {
  const r = createRegistry();
  let loads = 0;
  let css = 0;
  r.add("chat", "Chat", {
    load: async () => (loads++, { mount: () => surface() }),
    css: async () => void css++,
    sample: async () => ({ sample: { "a.b": 1 } }),
    live: async () => ({ maps: { get: { "a.b": { cap: "x.y" } } } }),
  });
  assert.deepEqual(r.names(), ["chat"]);
  assert.equal(loads, 0);
  const [a, b] = await Promise.all([r.resolve("chat"), r.resolve("chat")]);
  assert.equal(a, b);
  assert.equal(loads, 1);
  assert.equal(css, 1);
  assert.deepEqual(a.sample, { "a.b": 1 });
  assert.deepEqual(a.maps, { get: { "a.b": { cap: "x.y" } } });
});

test("default exports are accepted for sample and live", async () => {
  const r = createRegistry();
  r.add("m", "M", {
    load: async () => ({ mount: () => surface() }),
    sample: async () => ({ default: { q: 2 } }),
    live: async () => ({ default: { act: {} } }),
  });
  const m = await r.resolve("m");
  assert.deepEqual(m.sample, { q: 2 });
  assert.deepEqual(m.maps, { act: {} });
});

test("an unknown name rejects with the name; a duplicate registration throws", async () => {
  const r = createRegistry();
  await assert.rejects(() => r.resolve("nope"), /no surface named nope/);
  r.add("a", "A", { load: async () => ({ mount: () => surface() }) });
  assert.throws(() => r.add("a", "A", { load: async () => ({ mount: () => surface() }) }), /already registered/);
  assert.equal(r.has("a"), true);
  assert.equal(r.has("b"), false);
});

test("a failed load is not kept: the next ask tries again", async () => {
  const r = createRegistry();
  let n = 0;
  r.add("f", "F", {
    load: async () => {
      if (n++ === 0) throw new Error("chunk failed");
      return { mount: () => surface() };
    },
  });
  await assert.rejects(() => r.resolve("f"), /chunk failed/);
  await new Promise((x) => setTimeout(x, 0));
  assert.ok(await r.resolve("f"));
});

test("mount calls the surface's mount with the element and the context", async () => {
  const r = createRegistry();
  const seen: unknown[] = [];
  r.add("s", "S", { load: async () => ({ mount: (el, c) => (seen.push(el, c), surface()) }) });
  const el = {} as HTMLElement;
  await r.mount("s", el, ctx);
  assert.deepEqual(seen, [el, ctx]);
});

test("the base stylesheet loads before a surface's own", async () => {
  const order: string[] = [];
  const r = createRegistry({ base: async () => void order.push("base") });
  r.add("c", "C", { load: async () => ({ mount: () => surface() }), css: async () => void order.push("css") });
  await r.resolve("c");
  assert.deepEqual(order, ["base", "css"]);
});

test("the code is asked for together with the stylesheets, and the page waits for both", async () => {
  let styled = (): void => undefined;
  let asked = 0;
  const r = createRegistry({ base: () => new Promise<void>((ok) => (styled = ok)) });
  r.add("d", "D", { load: async () => (asked++, { mount: () => surface() }) });
  let there = false;
  const p = r.resolve("d").then(() => (there = true));
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(asked, 1, "the code does not wait for the stylesheet");
  assert.equal(there, false, "nothing is drawn without its styles");
  styled();
  await p;
});
