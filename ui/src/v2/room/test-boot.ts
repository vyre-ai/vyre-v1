// Shared by the room's tests: a room on the sample provider, and small readers over its tree.
import { createSampleData } from "./sample.ts";
import type { SampleData } from "./sample.ts";
import { createRoom } from "./room.ts";
import type { Room } from "./room.ts";
import type { SurfaceCtx } from "../surface.ts";
import { createTestClock } from "../clock.ts";
import { findAll, hasCls } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

/** Lets every pending promise chain finish. No timer: the sample answers in microtasks only. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};

export async function boot(opts: { start?: string[]; data?: SurfaceCtx["data"]; id?: string; copy?: SurfaceCtx["copy"]; save?: SurfaceCtx["save"] } = {}): Promise<{ room: Room; sample: SampleData; paints: () => number; actions: { type: string; [k: string]: unknown }[]; opened: unknown[]; clock: ReturnType<typeof createTestClock> }> {
  const sample = createSampleData();
  const clock = createTestClock();
  const actions: { type: string; [k: string]: unknown }[] = [];
  const opened: unknown[] = [];
  const ctx: SurfaceCtx = { view: "room", id: opts.id ?? "calls", theme: "light", ...(opts.start ? { start: opts.start } : {}), data: opts.data ?? sample.data, ...(opts.copy ? { copy: opts.copy } : {}), ...(opts.save ? { save: opts.save } : {}), now: clock.now, later: clock.later, onAction: (a) => actions.push(a), onOpen: (t) => opened.push(t) };
  let n = 0;
  const room = createRoom(ctx, () => n++);
  await room.ready;
  return { room, sample, paints: () => n, actions, opened, clock };
}

export const q = (room: Room, cls: string): VNode[] => findAll(room.tree(), (v) => hasCls(v, cls));
export const acts = (room: Room, act: string): VNode[] => findAll(room.tree(), (v) => v.act === act);
