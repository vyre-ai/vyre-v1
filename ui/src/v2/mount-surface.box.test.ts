// A window with a box of its own says so through the handle the app holds, so the app puts its box away: one box per screen.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "./clock.ts";
import { createMountSurface } from "./mount-surface.ts";
import { createRegistry } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

test("a window's own box is told to the app, once the window's code has arrived", async () => {
  let arrive = (): void => undefined;
  const code = new Promise<void>((done) => (arrive = done));
  const registry = createRegistry();
  registry.add("files", "Files", { load: async () => (await code, { mount: (): Surface => ({ update() {}, unmount() {}, hasBox: () => true }) }) } as never);
  const h = createMountSurface({ registry, clock: createTestClock(1), allowStart: false, pickFile: async () => null, providerFor: () => ({}) } as never)("files", {} as HTMLElement, {} as SurfaceCtx)!;
  assert.equal(h.hasBox?.(), false, "nothing of its own while the code is on its way");
  arrive();
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  assert.equal(h.hasBox?.(), true);
});
