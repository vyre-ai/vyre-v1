// A killed helper, a cut connection or a restarted server shows beside the chat within one tick (4 seconds, well under 10). The host clock and the data are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { watchThread, POLL_MS } from "./watches.ts";
import { DataError } from "../provider/types.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { WorkTruth } from "./work-truth.ts";

const WORK: WorkTruth = {
  at: 1000,
  now: true,
  done: false,
  missing: [{ kind: "working", text: "Sage" }],
  rows: [{ kind: "agent", id: "a1", agentId: "sage", name: "Sage", state: "working", step: "Checking the prices", startedAt: 900 }],
  plan: [],
};

const withHelper = (state: "working" | "stopped"): WorkTruth => ({
  ...WORK,
  rows: [...WORK.rows, { kind: "helper", id: "h1", agentId: "sage", name: "Read the contracts", state, startedAt: 900, ...(state === "stopped" ? { endedAt: 1000 } : {}) }],
  missing: state === "stopped" ? [{ kind: "stopped", text: "Helper" }] : WORK.missing,
  done: state === "stopped",
  now: state !== "stopped",
});

test("the work of the chat is read from the log at every tick while it is open: a killed helper shows as stopped, a cut connection makes the room say it can not reach the server, and the answer clears it", async () => {
  const timers: (() => void)[] = [];
  let work: unknown = WORK;
  let offline = false;
  let reads = 0;
  let onState: ((s: string) => void) | null = null;
  assert.ok(POLL_MS <= 10_000, "the work is asked for again within 10 seconds");
  const works: (WorkTruth | null)[] = [];
  const away: boolean[] = [];
  const ctx = {
    later: (_ms: number, fn: () => void) => (timers.push(fn), () => undefined),
    data: {
      follows: true,
      stream: (_n: string, _i: unknown, on: { state(s: string): void }) => ((onState = on.state), { close: () => undefined }),
      watch: () => () => undefined,
      get: async (name: string) => {
        if (name === "room.work") {
          reads++;
          if (offline) throw new DataError("The server could not be reached.", "network");
          return work;
        }
        if (name === "room.running") return [];
        return null;
      },
      act: async () => null,
    },
  } as unknown as SurfaceCtx;
  const pass = async (): Promise<void> => {
    for (const fn of timers.splice(0)) fn();
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const off = watchThread(ctx, { name: "room.threads", input: {} }, "t1", () => true, {
    frame: () => undefined,
    live: () => undefined,
    view: () => undefined,
    crew: () => undefined,
    running: () => undefined,
    work: (w) => void works.push(w),
    away: (v) => void away.push(v),
    busy: () => true,
    threads: () => undefined,
    guest: false,
  });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(works.at(-1)?.rows.length, 1, "the first read comes at once");

  // a helper is killed: the log says stopped at the next tick, 4 seconds later
  work = withHelper("stopped");
  const before = reads;
  await pass();
  assert.equal(reads, before + 1);
  assert.equal(works.at(-1)?.rows.find((r) => r.id === "h1")?.state, "stopped");
  assert.equal(away.at(-1), undefined, "still reachable");

  // the connection is cut: the next read fails on the way, 4 seconds later
  offline = true;
  await pass();
  assert.deepEqual(away, [true]);
  assert.equal(works.at(-1)?.rows.find((r) => r.id === "h1")?.state, "stopped", "nothing new is claimed while away");

  // the server is back: the answer clears it and brings the fresh picture
  offline = false;
  work = withHelper("working");
  await pass();
  assert.deepEqual(away, [true, false]);
  assert.equal(works.at(-1)?.rows.find((r) => r.id === "h1")?.state, "working");

  // the stream drops, then opens again: away at once, and the work is read again when it opens
  onState?.("reconnecting");
  assert.deepEqual(away, [true, false, true]);
  const later = reads;
  onState?.("open");
  assert.deepEqual(away, [true, false, true, false]);
  assert.equal(reads, later + 1, "the work is read again the moment the stream opens");
  await pass();

  for (const o of off) o();
});

test("a guest is never asked about the work: the server refuses it and it is not asked", async () => {
  const asked: string[] = [];
  const ctx = {
    later: () => () => undefined,
    data: {
      follows: true,
      stream: () => ({ close: () => undefined }),
      watch: () => () => undefined,
      get: async (name: string) => {
        asked.push(name);
        return null;
      },
      act: async () => null,
    },
  } as unknown as SurfaceCtx;
  const off = watchThread(ctx, { name: "room.threads", input: {} }, "t1", () => true, {
    frame: () => undefined,
    live: () => undefined,
    view: () => undefined,
    crew: () => undefined,
    running: () => undefined,
    work: () => undefined,
    away: () => undefined,
    busy: () => true,
    threads: () => undefined,
    guest: true,
  });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(asked.includes("room.work"), false);
  for (const o of off) o();
});
