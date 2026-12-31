import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "./clock.ts";
import { createMountSurface } from "./mount-surface.ts";
import { createRegistry } from "./registry.ts";
import type { Surface, SurfaceCtx } from "./surface.ts";

test("a window says it takes files of its own only when the page inside does: the app keeps its plus for nothing else", async () => {
  const made = (own: boolean): Surface => ({ update() {}, unmount() {}, ...(own ? { addFiles: () => true } : {}) });
  const registry = createRegistry();
  registry.add("data", "Data", { load: async () => ({ mount: () => made(false) }) } as never);
  registry.add("forum", "Forum", { load: async () => ({ mount: () => made(true) }) } as never);
  const open = createMountSurface({ registry, clock: createTestClock(1), allowStart: false, pickFile: async () => null, providerFor: () => ({}) } as never);
  const data = open("data", {} as HTMLElement, {} as SurfaceCtx)!;
  const forum = open("forum", {} as HTMLElement, {} as SurfaceCtx)!;
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  assert.equal(data.addFiles, undefined);
  assert.equal(forum.addFiles?.(), true);
});
