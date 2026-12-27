// "Add a goal" pressed on another page begins a sentence in the chat: the real window passes it on, also when the chat's code has not arrived yet.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "./clock.ts";
import { createMountSurface } from "./mount-surface.ts";
import { createRegistry } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

function windowOn() {
  const got: string[] = [];
  let arrive = (): void => undefined;
  const code = new Promise<void>((done) => (arrive = done));
  const registry = createRegistry();
  registry.add("room", "Room", { load: async () => (await code, { mount: (): Surface => ({ update() {}, unmount() {}, begin: (w) => void got.push(w) }) }) } as never);
  const clock = createTestClock(1);
  const h = createMountSurface({ registry, clock, allowStart: false, pickFile: async () => null, providerFor: () => ({}) } as never)("room", {} as HTMLElement, {} as SurfaceCtx)!;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  };
  return { h, got, settle, arrive: async () => (arrive(), settle()) };
}

test("a sentence to begin waits for the chat's code and is begun once", async () => {
  const w = windowOn();
  w.h.begin?.("goal");
  assert.deepEqual(w.got, []);
  await w.arrive();
  assert.deepEqual(w.got, ["goal"]);
  w.h.begin?.("goal");
  assert.deepEqual(w.got, ["goal", "goal"], "a press after that goes straight on");
});

test("a window closed before its code arrived begins nothing", async () => {
  const w = windowOn();
  w.h.begin?.("goal");
  w.h.unmount();
  await w.arrive();
  assert.deepEqual(w.got, []);
});
