// Ticks that come faster than a round of re-reads ask for ONE more round, never one per tick, and the last round starts after the last tick (rc.45, 30 Nov: a record open fired 211 to 232 calls).
import test from "node:test";
import assert from "node:assert/strict";
import { createRoundCoalescer } from "./round-coalesce.ts";
import { createRemoteScreenHooks } from "./remote-hooks.ts";

function clock() {
  let now = 0;
  const timers: { at: number; f: () => void; id: number }[] = [];
  let n = 0;
  return {
    set: (f: () => void, ms: number) => {
      const id = ++n;
      timers.push({ at: now + ms, f, id });
      return id;
    },
    clear: (h: unknown) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.f();
      }
      now = end;
    },
  };
}

test("a burst of 8 ticks while a round is in flight gives at most 2 rounds, and the last one starts after the last tick", () => {
  const c = clock();
  let flying = false;
  const idlers: (() => void)[] = [];
  const startedAt: number[] = [];
  let tickAt = 0;
  let lastTickAt = 0;
  let rounds = 0;
  const r = createRoundCoalescer({
    run: () => {
      rounds++;
      startedAt.push(tickAt);
      flying = true; // the round is in flight until the test ends it
    },
    busy: () => flying,
    onIdle: (f) => {
      idlers.push(f);
      return () => undefined;
    },
    wait: () => 120,
    set: c.set,
    clear: c.clear,
  });
  r.tick(); // the first tick starts a round after its short wait
  c.advance(120);
  assert.equal(rounds, 1);
  for (let i = 0; i < 8; i++) {
    c.advance(30);
    tickAt += 30;
    lastTickAt = tickAt;
    r.tick(); // ticks while the round is in flight
  }
  assert.equal(rounds, 1, "no round started while one is in flight");
  flying = false; // the round ends
  for (const f of idlers.splice(0)) f();
  c.advance(120);
  assert.equal(rounds, 2, "one more round, not eight");
  assert.ok(startedAt[1]! >= lastTickAt, "it started after the last tick, so it reads the final data");
  flying = false;
  c.advance(1000);
  assert.equal(rounds, 2, "nothing else was asked for");
});

test("a flush runs the waiting round at once; with nothing waiting it does nothing; stop drops what waits", () => {
  const c = clock();
  let ran = 0;
  const r = createRoundCoalescer({
    run: () => void ran++,
    busy: () => false,
    onIdle: (f) => (f(), () => undefined),
    wait: () => 120,
    set: c.set,
    clear: c.clear,
  });
  r.flush();
  assert.equal(ran, 0);
  r.tick();
  assert.equal(r.pending(), true);
  r.flush();
  assert.equal(ran, 1);
  c.advance(500);
  assert.equal(ran, 1, "the waiting timer was taken back");
  r.tick();
  r.stop();
  c.advance(500);
  assert.equal(ran, 1);
});

test("the hooks say when reads are in flight and call a waiting function once when none is", async () => {
  let release: (() => void) | null = null;
  const hooks = createRemoteScreenHooks({
    screens: new Map() as never,
    read: () =>
      new Promise((res) => {
        release = () => res({ n: 1 });
      }),
  });
  assert.equal(hooks.busy(), false);
  let idle = 0;
  const q = hooks.capQuery("x.y", {});
  const off = q.subscribe(() => undefined); // watching it starts the read
  assert.equal(hooks.busy(), true);
  hooks.onIdle(() => void idle++);
  assert.equal(idle, 0, "not while a read is in flight");
  release!();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(hooks.busy(), false);
  assert.equal(idle, 1, "once, when the last read ended");
  off();
  hooks.onIdle(() => void idle++);
  assert.equal(idle, 2, "at once when nothing is in flight");
  hooks.close();
});
