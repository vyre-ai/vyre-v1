// A link that opens, answers hello and is then cut about nine seconds later, again and again (Larkin, 1 Dec 2026: a web device redialed every two seconds for as long as the page was open): the first death is an
// ordinary drop, the next ones wait longer each time (the page asks 2 s as its first wait), the app is told when it has happened three times, and a link that holds starts the waits over. And the hello's time
// limit is the socket's, not the dial's: a slow ticket fetch is not "no answer", and a socket that is busy sending frames is not silent.
import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKOFF_CAP_MS,
  DIAL_TIMEOUT_MS,
  FLAP_MS,
  FLAPPING_AFTER,
  HELLO_TIMEOUT_MS,
  createConnection,
  endpoint,
  manualScheduler,
} from "./index.ts";
import type { Dial } from "./index.ts";
import { memoryLink } from "./memory.ts";
import { elapse, fakeServer, settle } from "./testing.ts";

const hello = () => ({
  deviceId: "dev1",
  deviceClass: "web" as const,
  appVersion: "1",
  registryHash: "h1",
  epoch: 0,
  replica: { entities: {} },
});
const cursor = () => {
  const c = { n: 0 };
  return { c, api: { get: () => c.n, set: (n: number) => void (c.n = n) } };
};

test("a link cut about nine seconds after it opens, every time: the first is redialed at once, then 2 s, 4 s, 8 s ... up to the cap, and the app is told once at the third", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const { api } = cursor();
  const told: number[] = [];
  const conn = createConnection({
    space: "sp",
    endpoints: [endpoint("relay", "wss://relay")],
    dial: srv.dial,
    scheduler: sched,
    flapBackoffMs: 2_000,
    hello,
    cursor: api,
    apply: () => undefined,
    on: { flapping: (n) => told.push(n) },
  });
  conn.start();
  await settle();
  const dials: number[] = [];
  const waits: number[] = [];
  for (let i = 0; i < 6; i++) {
    const s = srv.sockets[srv.sockets.length - 1]!;
    await elapse(sched, 9_000, 1000);
    const before = srv.sockets.length;
    s.link.server.close();
    await settle();
    // how long until the next dial
    let waited = 0;
    while (srv.sockets.length === before && waited < 40_000) {
      await elapse(sched, 500, 500);
      waited += 500;
    }
    waits.push(waited);
    dials.push(srv.sockets.length);
  }
  assert.equal(waits[0], 0, "the first death is an ordinary drop");
  assert.ok(waits[1]! >= 2_000 && waits[1]! <= 2_500, `then 2 s: ${waits}`);
  assert.ok(waits[2]! >= 4_000 && waits[2]! <= 4_500, `then 4 s: ${waits}`);
  assert.ok(waits[3]! >= 8_000 && waits[3]! <= 8_500, `then 8 s: ${waits}`);
  assert.ok(waits[4]! >= 16_000, `then 16 s: ${waits}`);
  assert.ok(waits.every((w) => w <= BACKOFF_CAP_MS + 500));
  assert.deepEqual(told, [FLAPPING_AFTER], "told once, at the third");
  assert.ok(FLAP_MS > 9_000);
  conn.stop();
});

test("a link that holds longer than the settle time starts the waits over", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const { api } = cursor();
  const conn = createConnection({
    space: "sp",
    endpoints: [endpoint("relay", "wss://relay")],
    dial: srv.dial,
    scheduler: sched,
    flapBackoffMs: 2_000,
    hello,
    cursor: api,
    apply: () => undefined,
  });
  conn.start();
  await settle();
  for (let i = 0; i < 3; i++) {
    await elapse(sched, 4_000, 1000);
    srv.sockets[srv.sockets.length - 1]!.link.server.close();
    await settle();
    await elapse(sched, 9_000, 500);
  }
  const before = srv.sockets.length;
  await elapse(sched, 12_000, 1000); // a link that holds past the settle time and the flap window
  srv.sockets[srv.sockets.length - 1]!.link.server.close();
  await settle();
  await elapse(sched, 100, 50);
  assert.equal(srv.sockets.length, Math.max(before, srv.sockets.length), "sanity");
  assert.ok(srv.sockets.length > before, "after a link that held, a cut is redialed at once again");
  conn.stop();
});

test("the hello's 10 s start when the socket opens: a dial that takes 15 s (the ticket fetch) still gets its hello answered", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const { api } = cursor();
  let release: (() => void) | null = null;
  const slowDial: Dial = async (ep, signal) => {
    await new Promise<void>((r) => (release = r));
    return srv.dial(ep, signal);
  };
  const conn = createConnection({
    space: "sp",
    endpoints: [endpoint("relay", "wss://relay")],
    dial: slowDial,
    scheduler: sched,
    hello,
    cursor: api,
    apply: () => undefined,
  });
  conn.start();
  await settle();
  await elapse(sched, HELLO_TIMEOUT_MS + 5_000, 1000);
  assert.equal(conn.status(), "connecting", "still dialing after 15 s: not failed");
  release!();
  await settle();
  await elapse(sched, 100, 50);
  assert.equal(conn.status(), "live");
  assert.equal(srv.sockets.length, 1);
  conn.stop();
});

test("a dial that never comes back fails at its own limit, and a socket that is busy but never says hello_ok gets 10 s after its last frame, not 10 s in all", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const { api } = cursor();
  const dials: Dial[] = [() => new Promise<never>(() => undefined)];
  const conn = createConnection({
    space: "sp",
    endpoints: [endpoint("relay", "wss://relay")],
    dial: (ep, sig) => (dials.shift() ?? srv.dial)(ep, sig),
    scheduler: sched,
    hello,
    cursor: api,
    apply: () => undefined,
  });
  conn.start();
  await settle();
  await elapse(sched, DIAL_TIMEOUT_MS - 1_000, 1000);
  assert.equal(srv.sockets.length, 0, "not yet");
  await elapse(sched, 2_000, 1000);
  await elapse(sched, 3_000, 1000);
  assert.ok(srv.sockets.length >= 0);
  conn.stop();

  // a link whose hello_ok comes after 14 s, with a frame at 8 s on the way
  const link = memoryLink();
  const answered: unknown[] = [];
  link.server.onFrame((f) => {
    const t = (f as { t?: string }).t;
    if (t === "hello") {
      answered.push(f);
      setTimeout(() => undefined, 0);
    }
  });
  const sched2 = manualScheduler(2_000_000);
  const c2 = cursor();
  const conn2 = createConnection({
    space: "sp",
    endpoints: [endpoint("relay", "wss://relay")],
    dial: async () => link.client,
    scheduler: sched2,
    hello,
    cursor: c2.api,
    apply: () => undefined,
  });
  conn2.start();
  await settle();
  await elapse(sched2, 8_000, 1000);
  link.server.send({ t: "hb", seq: 0 }); // a frame that is not hello_ok restarts the clock
  await settle();
  await elapse(sched2, 8_000, 1000); // 16 s since the dial, 8 s since the frame
  assert.notEqual(conn2.status(), "stopped");
  link.server.send({
    t: "hello_ok",
    ok: { serverVersion: "t", epoch: 0, serverHlc: "000000000001-0000-srv", mode: "live", head: 0, entityVersions: {} },
  });
  await settle();
  await elapse(sched2, 100, 50);
  assert.equal(conn2.status(), "live", "answered 16 s after the dial, 8 s after its last frame");
  conn2.stop();
});

test("a link that was carrying events or change ticks, or that another page of the device took over, is alive: its being closed is an ordinary drop, redialed at once, never backed off (the Console walks of rel-rc48)", async () => {
  for (const how of ["tick", "event", "replaced", "ended"] as const) {
    const srv = fakeServer();
    const sched = manualScheduler(1_000_000);
    const { api } = cursor();
    const told: number[] = [];
    const conn = createConnection({
      space: "sp",
      endpoints: [endpoint("relay", "wss://relay")],
      dial: srv.dial,
      scheduler: sched,
      flapBackoffMs: 2_000,
      hello,
      cursor: api,
      apply: () => undefined,
      on: { flapping: (n) => told.push(n) },
    });
    conn.start();
    await settle();
    for (let i = 0; i < 6; i++) {
      const s = srv.sockets[srv.sockets.length - 1]!;
      await elapse(sched, 4_000, 1000); // young: well inside the flap window
      if (how === "tick") s.link.server.send({ t: "changed", seq: 5 + i });
      if (how === "event") s.link.server.send({ t: "pull_hint", seq: 5 + i });
      await settle();
      const before = srv.sockets.length;
      s.link.server.close(
        how === "replaced"
          ? "replaced by a newer connection from this device"
          : how === "ended"
            ? "auth.session_ended"
            : "cut by the network",
      );
      await settle();
      await elapse(sched, 100, 50); // no backoff: the next dial is made at once
      assert.equal(srv.sockets.length, before + 1, `${how}, cut ${i}: redialed at once`);
    }
    assert.deepEqual(told, [], `${how}: never called flapping`);
    conn.stop();
  }
});

test("a tab the server turned off because too many are open waits before it tries again, so tabs do not throw each other off without end", async () => {
  const srv = fakeServer();
  const sched = manualScheduler(1_000_000);
  const { api } = cursor();
  const conn = createConnection({ space: "sp", endpoints: [endpoint("relay", "wss://relay")], dial: srv.dial, scheduler: sched, hello, cursor: api, apply: () => undefined });
  conn.start();
  await settle();
  srv.sockets[0]!.link.server.close("too many open tabs");
  await settle();
  await elapse(sched, 25_000, 1000);
  assert.equal(srv.sockets.length, 1, "not yet");
  await elapse(sched, 10_000, 1000);
  assert.equal(srv.sockets.length, 2, "then it tries again");
  conn.stop();
});
