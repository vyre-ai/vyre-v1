// What the open chat keeps asking about after it opens. The host clock and the data are stand-ins: no page, no timers.
import test from "node:test";
import assert from "node:assert/strict";
import { watchThread } from "./watches.ts";
import type { SurfaceCtx } from "../surface.ts";

test("a chat that is told of changes still asks again while it shows somebody writing, and stops asking once nobody is", async () => {
  const timers: (() => void)[] = [];
  let writing = [{ by: "otto", text: "" }, { by: "mira", text: "" }];
  const heard: (string | undefined)[] = [];
  let asked = 0;
  const ctx = {
    later: (_ms: number, fn: () => void) => (timers.push(fn), () => undefined),
    data: {
      follows: true,
      stream: () => ({ close: () => undefined }),
      watch: () => () => undefined,
      get: async (name: string) => (name === "room.live" ? (asked++, writing) : null),
      act: async () => null,
    },
  } as unknown as SurfaceCtx;
  watchThread(ctx, { name: "room.threads", input: {} }, "t1", () => true, { frame: () => undefined, live: (l) => heard.push(l.map((t) => t.by).join(" ") || undefined), view: () => undefined, crew: () => undefined, running: () => undefined, busy: () => false, threads: () => undefined, guest: true });
  const pass = async (): Promise<void> => {
    for (const fn of timers.splice(0)) fn();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  await pass();
  assert.deepEqual(heard, ["otto mira"]);
  // the reply ended with no signal to this page
  writing = [];
  await pass();
  assert.deepEqual(heard, ["otto mira", undefined]);
  await pass();
  await pass();
  assert.equal(asked, 2);
});

test("a chat whose last reply just ended opens: the kept messages come at once, before the page has them on order, and what runs in the background is asked for", async () => {
  const seen: string[] = [];
  const ran: unknown[] = [];
  const ctx = {
    later: () => () => undefined,
    data: {
      follows: true,
      stream: (_n: string, _i: unknown, on: { frame(f: unknown): void }) => (on.frame({ type: "end", turnId: "turn_1", messageId: "m1" }), { close: () => undefined }),
      watch: () => () => undefined,
      get: async (name: string) => (name === "room.running" ? [{ id: "run_1" }] : null),
      act: async () => null,
    },
  } as unknown as SurfaceCtx;
  const off = watchThread(ctx, { name: "room.threads", input: {} }, "t1", () => true, { frame: (f) => seen.push((f as { type: string }).type), live: () => undefined, view: () => undefined, crew: () => undefined, running: (r) => ran.push(r), busy: () => false, threads: () => undefined, guest: false, shut: () => undefined });
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.deepEqual(seen, ["end"]);
  assert.deepEqual(ran.at(-1), [{ id: "run_1" }]);
  for (const o of off) o();
});
