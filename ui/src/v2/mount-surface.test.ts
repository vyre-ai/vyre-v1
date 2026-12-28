// ctx.mountSurface: answers at once, loads behind the handle, gives the child its own data and the host's clock, never mounts after unmount, passes only the part to open from start on a live Space.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "./clock.ts";
import { LOAD_AGAIN_MS, LOAD_LINE } from "./keep-loading.ts";
import { createMountSurface } from "./mount-surface.ts";
import { createSampleProvider } from "./provider/sample.ts";
import { createRegistry } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));
const el = (): HTMLElement => ({ textContent: "" }) as unknown as HTMLElement;

function setup(allowStart = true, line = { up: true }) {
  const mounted: SurfaceCtx[] = [];
  const updates: Partial<SurfaceCtx>[] = [];
  const log: string[] = [];
  const registry = createRegistry();
  registry.add("child", "Child", {
    load: async () => {
      if (!line.up) throw new Error("Loading module http://127.0.0.1/child-123.js failed.");
      return {
        mount: (_e, ctx): Surface => {
          mounted.push(ctx);
          return { update: (c) => void updates.push(c), unmount: () => void log.push("unmount") };
        },
      };
    },
    sample: async () => ({ sample: { "child.q": "own" } }),
  });
  const clock = createTestClock(5000);
  const mount = createMountSurface({
    registry,
    clock,
    allowStart,
    pickFile: async () => null,
    providerFor: (r, c) => createSampleProvider(r.sample, c),
  });
  const parent = {
    view: "a",
    theme: "light",
    start: ["fake"],
    data: createSampleProvider({ "parent.q": "theirs" }),
    now: () => 1,
    later: () => () => undefined,
  } as unknown as SurfaceCtx;
  return { mount, mounted, updates, log, clock, parent };
}

test("an unregistered name answers null; a registered one answers a handle at once and mounts after its code loads", async () => {
  const s = setup();
  assert.equal(s.mount("nope", el(), s.parent), null);
  const h = s.mount("child", el(), s.parent);
  assert.ok(h);
  assert.equal(s.mounted.length, 0);
  await tick();
  assert.equal(s.mounted.length, 1);
});

test("the child gets its own data, the host's clock and the door, whatever the parent passed", async () => {
  const s = setup();
  s.mount("child", el(), s.parent);
  await tick();
  const c = s.mounted[0]!;
  assert.equal(await c.data.get("child.q"), "own");
  await assert.rejects(() => c.data.get("parent.q"));
  assert.equal(c.now(), 5000);
  let ran = false;
  c.later(10, () => (ran = true));
  s.clock.advance(10);
  assert.equal(ran, true);
  assert.equal(typeof c.mountSurface, "function");
  assert.equal(typeof c.pickFile, "function", "a child gets the host's file picker");
  assert.equal(c.view, "a");
});

test("updates sent before the code arrives are applied after it; data, clock and start from a parent update are ignored", async () => {
  const s = setup(false);
  const h = s.mount("child", el(), s.parent)!;
  h.update({ view: "b", data: createSampleProvider({}), now: () => 9, start: ["x"] });
  await tick();
  assert.deepEqual(s.updates, [{ view: "b" }]);
  assert.equal(s.mounted[0]!.start, undefined, "no start tokens on a live Space");
  h.update({ theme: "dark" });
  assert.deepEqual(s.updates.at(-1), { theme: "dark" });
});

test("unmount before the code arrives mounts nothing; after, it unmounts the child once", async () => {
  const s = setup();
  s.mount("child", el(), s.parent)!.unmount();
  await tick();
  assert.equal(s.mounted.length, 0);
  const h = s.mount("child", el(), s.parent)!;
  await tick();
  h.unmount();
  h.unmount();
  assert.deepEqual(s.log, ["unmount"]);
});

// Back from an old page came to Settings with every part closed: the window the shell mounts was never told which part to open.
test("on a live Space a child is still told which part to open, at mount and later, and nothing else from start", async () => {
  const s = setup(false);
  const h = s.mount("child", el(), { ...s.parent, start: ["page=profile", "fake"] })!;
  await tick();
  assert.deepEqual(s.mounted[0]!.start, ["page=profile"]);
  h.update({ start: ["say", "page=servers"] });
  assert.deepEqual(s.updates.at(-1)!.start, ["page=servers"]);
  h.update({ start: ["page=general", "license", "joined"] });
  assert.deepEqual(s.updates.at(-1)!.start, ["page=general", "license"], "a button that says Enter a license code opens the field");
});

test("a window whose code does not arrive says so in plain words and opens by itself; a closed one never does", async () => {
  const line = { up: false };
  const s = setup(true, line);
  /** An element that keeps what is put in it, as a window does. */
  const pane = () => {
    const lines: { textContent: string }[] = [];
    const createElement = () => {
      const p = { textContent: "", style: {}, setAttribute() {}, remove: () => void lines.splice(lines.indexOf(p), 1) };
      return p;
    };
    return { lines, el: { ownerDocument: { createElement }, append: (p: { textContent: string }) => void lines.push(p) } as unknown as HTMLElement };
  };
  const [open, shut] = [pane(), pane()];
  s.mount("child", open.el, s.parent)!.update({ view: "b" });
  const closed = s.mount("child", shut.el, s.parent)!;
  await tick();
  assert.deepEqual(open.lines.map((l) => l.textContent), [LOAD_LINE], "without the address of a file");
  closed.unmount();
  line.up = true;
  s.clock.advance(LOAD_AGAIN_MS);
  await tick();
  assert.deepEqual([open.lines, shut.lines], [[], []], "the line is gone once the window is there");
  assert.deepEqual(s.mounted.map((m) => m.view), ["b"]);
  assert.equal(s.clock.pending(), 0);
});

test("files handed over before the window's code has loaded are kept and given to it", async () => {
  const got: { text: string; names: string[] }[] = [];
  const registry = createRegistry();
  registry.add("chat", "Chat", {
    load: async () => ({
      mount: (): Surface => ({
        update: () => undefined,
        say: (text, files) => (got.push({ text, names: (files ?? []).map((f) => f.name) }), true),
        unmount: () => undefined,
      }),
    }),
    sample: async () => ({ sample: {} }),
  });
  const clock = createTestClock(5000);
  const mount = createMountSurface({ registry, clock, allowStart: true, pickFile: async () => null, providerFor: (r, c) => createSampleProvider(r.sample, c) });
  const h = mount("chat", el(), setup().parent);
  assert.equal(h?.say?.("see this", [new File(["x"], "shot.png")]), true);
  assert.equal(got.length, 0);
  await tick();
  assert.deepEqual(got, [{ text: "see this", names: ["shot.png"] }]);
});

test("a name pressed in the window path reaches the page, and a page with no way of its own gets it as the thing to open", async () => {
  const plain = setup();
  const a = plain.mount("child", el(), plain.parent)!;
  await tick();
  a.way!("");
  assert.deepEqual(plain.updates.at(-1), { id: "" });

  const went: string[] = [];
  const registry = createRegistry();
  registry.add("own", "Own", {
    load: async () => ({ mount: (): Surface => ({ update: () => undefined, way: (id) => void went.push(id), unmount: () => undefined }) }),
    sample: async () => ({ sample: {} }),
  });
  const mount = createMountSurface({ registry, clock: createTestClock(1), allowStart: true, pickFile: async () => null, providerFor: (r, c) => createSampleProvider(r.sample, c) });
  const b = mount("own", el(), plain.parent)!;
  await tick();
  b.way!("f1");
  assert.deepEqual(went, ["f1"]);
});
