// The surface host: mount once the load is done, hand updates to the surface, take it down cleanly, and never mount after it is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../../../../ui/src/v2/clock.ts";
import { LOAD_AGAIN_MS, LOAD_LINE } from "../../../../ui/src/v2/keep-loading.ts";
import { createRegistry } from "../../../../ui/src/v2/registry.ts";
import { createSampleProvider } from "../../../../ui/src/v2/provider/sample.ts";
import type { Surface, SurfaceCtx } from "../../../../ui/src/v2/surface.ts";
import { AHEAD_MS, createSurfaceHost } from "./host.ts";
import type { HostState } from "./host.ts";

const clock = createTestClock();
const el = (): HTMLElement => ({ textContent: "kept" }) as unknown as HTMLElement;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

function setup() {
  const log: string[] = [];
  const mounted: SurfaceCtx[] = [];
  const updates: Partial<SurfaceCtx>[] = [];
  const registry = createRegistry();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const make = (name: string, slow = false) =>
    registry.add(name, name, {
      load: async () => {
        if (slow) await gate;
        return {
          mount: (_el, ctx): Surface => {
            log.push(`mount ${name}`);
            mounted.push(ctx);
            return {
              update: (c) => void updates.push(c),
              unmount: () => void log.push(`unmount ${name}`),
            };
          },
        };
      },
      sample: async () => ({ sample: { q: 1 } }),
    });
  make("one");
  make("two");
  make("slow", true);
  const states: [HostState, string | null][] = [];
  const deps = {
    registry,
    allowStart: true,
    providerFor: (r: { sample: Record<string, unknown> }, c: typeof clock) => createSampleProvider(r.sample, c),
    onState: (s: HostState, e: string | null) => void states.push([s, e]),
  };
  return { log, mounted, updates, deps, states, release, registry };
}

test("attach loads the surface and mounts it with the context, on the sample data", async () => {
  const s = setup();
  const h = createSurfaceHost(s.deps, { name: "one", view: "home", id: "7", theme: "dark", start: ["a"], clock });
  h.attach(el());
  assert.equal(h.state(), "loading");
  await tick();
  assert.equal(h.state(), "mounted");
  const ctx = s.mounted[0]!;
  assert.equal(ctx.view, "home");
  assert.equal(typeof ctx.pickFile, "function", "every surface gets a file picker");
  assert.equal(ctx.id, "7");
  assert.equal(ctx.theme, "dark");
  assert.deepEqual(ctx.start, ["a"]);
  assert.equal(await ctx.data.get("q"), 1);
});

test("update passes only what changed to the surface", async () => {
  const s = setup();
  const h = createSurfaceHost(s.deps, { name: "one", view: "home", theme: "light", clock });
  h.attach(el());
  await tick();
  h.update({ theme: "dark" });
  h.update({ view: "list", theme: "dark" });
  h.update({ theme: "dark" });
  assert.deepEqual(s.updates, [{ theme: "dark" }, { view: "list" }]);
});

test("a new name takes the old surface down before the next mounts", async () => {
  const s = setup();
  const target = el();
  const h = createSurfaceHost(s.deps, { name: "one", theme: "light", clock });
  h.attach(target);
  await tick();
  h.update({ name: "two" });
  assert.equal(target.textContent, "");
  await tick();
  assert.deepEqual(s.log, ["mount one", "unmount one", "mount two"]);
});

test("dispose unmounts, empties the element and says idle; a later load never mounts", async () => {
  const s = setup();
  const target = el();
  const h = createSurfaceHost(s.deps, { name: "one", theme: "light", clock });
  h.attach(target);
  await tick();
  h.dispose();
  assert.deepEqual(s.log, ["mount one", "unmount one"]);
  assert.equal(target.textContent, "");
  assert.equal(h.state(), "idle");

  const late = createSurfaceHost(s.deps, { name: "slow", theme: "light", clock });
  late.attach(el());
  late.dispose();
  s.release();
  await tick();
  assert.deepEqual(s.log, ["mount one", "unmount one"], "the slow surface never mounted after dispose");
});

test("a name changed during a load drops the first load", async () => {
  const s = setup();
  const h = createSurfaceHost(s.deps, { name: "slow", theme: "light", clock });
  h.attach(el());
  h.update({ name: "one" });
  await tick();
  s.release();
  await tick();
  assert.deepEqual(s.log, ["mount one"]);
});

test("an unknown surface and a mount that throws are reported as failed with the reason", async () => {
  const s = setup();
  const a = createSurfaceHost(s.deps, { name: "nope", theme: "light", clock });
  a.attach(el());
  await tick();
  assert.equal(a.state(), "failed");
  assert.deepEqual(s.states.at(-1), ["failed", "no surface named nope"]);
  s.registry.add("bad", "Bad", {
    load: async () => ({
      mount: () => {
        throw new Error("boom");
      },
    }),
  });
  const b = createSurfaceHost(s.deps, { name: "bad", theme: "light", clock });
  b.attach(el());
  await tick();
  assert.deepEqual(s.states.at(-1), ["failed", "boom"]);
});

test("a surface that throws on unmount does not stop the next one", async () => {
  const s = setup();
  s.registry.add("rude", "Rude", {
    load: async () => ({
      mount: (): Surface => ({
        update() {},
        unmount() {
          throw new Error("no");
        },
      }),
    }),
  });
  const h = createSurfaceHost(s.deps, { name: "rude", theme: "light", clock });
  h.attach(el());
  await tick();
  h.update({ name: "one" });
  await tick();
  assert.deepEqual(s.log, ["mount one"]);
  assert.equal(h.state(), "mounted");
});

test("start tokens reach a surface on sample data and never on a live Space", async () => {
  const s = setup();
  const live = createSurfaceHost(
    { ...s.deps, allowStart: false },
    { name: "one", theme: "light", clock, start: ["fake-keys"] },
  );
  live.attach(el());
  await tick();
  assert.equal(s.mounted[0]!.start, undefined);
  live.update({ start: ["more"] });
  assert.deepEqual(s.updates, []);
  const sample = createSurfaceHost(s.deps, { name: "one", theme: "light", clock, start: ["fake-keys"] });
  sample.attach(el());
  await tick();
  assert.deepEqual(s.mounted[1]!.start, ["fake-keys"]);
});

test("which part of a page to open reaches a surface on a live Space too, and nothing else does", async () => {
  const s = setup();
  const live = createSurfaceHost(
    { ...s.deps, allowStart: false },
    { name: "one", theme: "light", clock, start: ["fake-keys", "page=servers", "page=Not a part"] },
  );
  live.attach(el());
  await tick();
  assert.deepEqual(s.mounted[0]!.start, ["page=servers"]);
  live.update({ start: ["page=members", "say"] });
  assert.deepEqual(s.updates, [{ start: ["page=members"] }]);
});

/** A page whose code only arrives once the line is back. */
function down(s: ReturnType<typeof setup>) {
  const line = { up: false, asked: 0 };
  s.registry.add("far", "Far", {
    load: async () => {
      line.asked++;
      if (!line.up) throw new Error("Loading module http://127.0.0.1/far-123.js failed.");
      return {
        mount: (_el, ctx): Surface => {
          s.mounted.push(ctx);
          return { update() {}, unmount() {} };
        },
      };
    },
  });
  return line;
}

test("a page whose code does not arrive says so in plain words, and opens by itself where you are by then", async () => {
  const s = setup();
  const line = down(s);
  const c = createTestClock();
  const h = createSurfaceHost(s.deps, { name: "far", id: "first", theme: "light", clock: c });
  h.attach(el());
  await tick();
  c.advance(LOAD_AGAIN_MS);
  await tick();
  assert.equal(line.asked, 2);
  assert.deepEqual(s.states, [["loading", null], ["waiting", LOAD_LINE]], "said once, without the address of a file");
  h.update({ id: "second" });
  line.up = true;
  c.advance(LOAD_AGAIN_MS);
  await tick();
  assert.equal(h.state(), "mounted");
  assert.deepEqual(s.mounted.map((m) => m.id), ["second"]);
  assert.equal(c.pending(), 0);
});

test("a page you left is not asked for again, and never opens over the next one", async () => {
  const s = setup();
  const line = down(s);
  const c = createTestClock();
  const h = createSurfaceHost(s.deps, { name: "far", theme: "light", clock: c });
  h.attach(el());
  await tick();
  h.update({ name: "one" });
  await tick();
  line.up = true;
  c.advance(LOAD_AGAIN_MS * 3);
  await tick();
  assert.equal(line.asked, 1);
  assert.deepEqual(s.log, ["mount one"]);
  assert.equal(s.mounted.length, 1);
});

test("the chat page is fetched while Home sits there, so the first chat does not wait for its code", async () => {
  const registry = createRegistry();
  const clock = createTestClock();
  let chat = 0;
  const load = async () => ({ mount: (): Surface => ({ update: () => undefined, unmount: () => undefined }) });
  const sample = async () => ({ sample: {} });
  registry.add("shell", "Vyre", { load, sample });
  registry.add("room", "Room", { load: async () => (chat++, load()), sample });
  const deps = { registry, allowStart: true, providerFor: (r: { sample: Record<string, unknown> }, c: typeof clock) => createSampleProvider(r.sample, c) };
  const h = createSurfaceHost(deps, { name: "shell", clock });
  h.attach(el());
  await tick();
  assert.equal(chat, 0, "not before Home itself is there and has had a moment");
  clock.advance(AHEAD_MS);
  await tick();
  assert.equal(chat, 1);
  h.dispose();
});
