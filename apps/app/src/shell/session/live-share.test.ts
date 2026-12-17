// Tabs of one browser share one live link (live-share.ts): one leader holds the socket, the others follow, and the lock passes on when the leader's tab goes.
import test from "node:test";
import assert from "node:assert/strict";
import { createSharedLiveLink } from "./live-share.ts";
import type { LockApi, TabChannel } from "./live-share.ts";
import type { LiveLink, LiveLinkOptions, LiveStatus } from "./live.ts";

/** navigator.locks: exclusive, queued in order, released when the holder's promise settles; a request can be cancelled while it waits; `steal` takes the lock now and rejects the holder's request. */
function fakeLocks(): LockApi {
  const queue = new Map<string, { run: () => void }[]>();
  const held = new Set<string>();
  const holder = new Map<string, { reject: (e: Error) => void; done: () => void }>();
  const next = (name: string): void => {
    if (held.has(name)) return;
    const w = queue.get(name)?.shift();
    if (w) w.run();
  };
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        let over = false;
        const w = {
          run: () => {
            held.add(name);
            const done = (): void => {
              if (over) return;
              over = true;
              held.delete(name);
              holder.delete(name);
              next(name);
            };
            holder.set(name, {
              reject: (e) => {
                over = true; // taken from this holder: the lock is not free, the thief has it
                reject(e);
              },
              done,
            });
            void callback().finally(() => {
              if (over) return;
              resolve(undefined);
              done();
            });
          },
        };
        if (options.steal) {
          holder.get(name)?.reject(Object.assign(new Error("stolen"), { name: "AbortError" }));
          held.delete(name);
          w.run();
          return;
        }
        const q = queue.get(name) ?? [];
        queue.set(name, q);
        q.push(w);
        options.signal?.addEventListener("abort", () => {
          const i = q.indexOf(w);
          if (i >= 0) {
            q.splice(i, 1);
            reject(new Error("aborted"));
          }
        });
        next(name);
      });
    },
  };
}

/** BroadcastChannel: a message reaches every other channel of the same name. */
function fakeChannels(): (name: string) => TabChannel {
  const all = new Map<string, Set<TabChannel>>();
  return (name) => {
    const set = all.get(name) ?? new Set<TabChannel>();
    all.set(name, set);
    const me: TabChannel = {
      onmessage: null,
      postMessage(m) {
        for (const other of set)
          if (other !== me) queueMicrotask(() => other.onmessage?.({ data: JSON.parse(JSON.stringify(m)) }));
      },
      close() {
        set.delete(me);
      },
    };
    set.add(me);
    return me;
  };
}

const tick = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r));
};

/** A tab's visibility: whether it is shown, and the call that tells it it came to the front. */
function visibility(shown: boolean) {
  const cbs = new Set<() => void>();
  const v = {
    shown,
    show() {
      v.shown = true;
      for (const f of [...cbs]) f();
    },
    hide() {
      v.shown = false;
    },
    deps: {
      shown: () => v.shown,
      onShown: (cb: () => void) => {
        cbs.add(cb);
        return () => cbs.delete(cb);
      },
    },
  };
  return v;
}

function tab(
  locks: LockApi,
  channel: (n: string) => TabChannel,
  made: LiveLinkOptions[],
  sent: unknown[],
  vis = visibility(true),
  stops: number[] = [],
) {
  const seen = { changes: [] as number[], status: [] as LiveStatus[], turns: [] as unknown[], typing: [] as unknown[] };
  const link = createSharedLiveLink(
    {
      baseUrl: "https://alex.vyre.run",
      token: () => "t",
      deviceId: "dev_a",
      registryHash: "h",
      onChange: (s) => seen.changes.push(s),
      onStatus: (s) => seen.status.push(s),
      onTurn: (f) => seen.turns.push(f),
      onTyping: (f) => seen.typing.push(f),
    },
    {
      locks,
      channel,
      ...vis.deps,
      make: (o) => {
        made.push(o);
        let st: LiveStatus = "offline";
        const l: LiveLink = {
          start() {
            st = "live";
            o.onStatus?.("live");
          },
          stop() {
            st = "offline";
            stops.push(made.length);
          },
          send(f) {
            sent.push(f);
            return true;
          },
          status: () => st,
        };
        return l;
      },
    },
  );
  return { link, seen, vis };
}

test("two tabs of one device open one link: the second follows the first, hears its changes, turns and typing, and its typing goes out through the leader", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent);
  const b = tab(locks, channel, made, sent, visibility(false));
  a.link.start();
  await tick();
  b.link.start();
  await tick();
  assert.equal(made.length, 1, "one link between two tabs");
  assert.equal(a.link.status(), "live");
  assert.equal(b.link.status(), "live", "the follower learns the status from the leader");
  made[0]!.onChange(7);
  made[0]!.onTurn?.({ t: "turn", n: 1 });
  made[0]!.onTyping?.({ t: "typing" });
  await tick();
  assert.deepEqual(a.seen.changes, [7]);
  assert.deepEqual(b.seen.changes, [7]);
  assert.equal(b.seen.turns.length, 1);
  assert.equal(b.seen.typing.length, 1);
  assert.equal(b.link.send({ t: "typing", chat: "c1" }), true);
  await tick();
  assert.deepEqual(sent, [{ t: "typing", chat: "c1" }], "the follower's frame left on the leader's socket");
});

test("when the leader's tab goes, the next tab takes the lock and dials", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent);
  const b = tab(locks, channel, made, sent, visibility(false));
  a.link.start();
  await tick();
  b.link.start();
  await tick();
  assert.equal(made.length, 1);
  a.link.stop();
  await tick();
  assert.equal(made.length, 2, "the second tab leads now and made its own link");
  assert.equal(b.link.status(), "live");
  made[1]!.onChange(9);
  assert.deepEqual(
    b.seen.changes.filter((n) => n !== 0),
    [9],
    "the change reached it (and the hand-over tick re-read once)",
  );
  b.link.stop();
  assert.equal(b.link.status(), "offline");
});

test("a tab stopped before it ever led leaves the queue and makes no link", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent);
  const b = tab(locks, channel, made, sent, visibility(false));
  a.link.start();
  await tick();
  b.link.start();
  await tick();
  b.link.stop();
  a.link.stop();
  await tick();
  assert.equal(made.length, 1, "the stopped follower did not take over");
});

test("where the browser has no Web Locks the page opens its own link, as before", () => {
  const made: LiveLinkOptions[] = [];
  const link = createSharedLiveLink(
    { baseUrl: "https://alex.vyre.run", token: () => "t", deviceId: "d", registryHash: "h", onChange: () => undefined },
    {
      locks: null,
      channel: null,
      make: (o) => {
        made.push(o);
        return { start: () => undefined, stop: () => undefined, send: () => false, status: () => "offline" };
      },
    },
  );
  assert.equal(made.length, 1, "the plain link is made at once");
  assert.equal(link.status(), "offline");
});

test("leadership follows the tab that is looked at: the tab that comes to the front takes the socket, the one that held it follows, and nothing is lost across the hand-over", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [],
    stops: number[] = [];
  const a = tab(locks, channel, made, sent, visibility(true), stops);
  const b = tab(locks, channel, made, sent, visibility(false), stops);
  a.link.start();
  await tick();
  b.link.start();
  await tick();
  assert.equal(made.length, 1, "A holds the socket, B follows");
  // the person switches to B; A is hidden. The browser slows a hidden tab's timers (a minute apart after a few minutes), so A must not hold the socket now
  a.vis.hide();
  b.vis.show();
  await tick();
  assert.equal(made.length, 2, "B took the lock and made its own link");
  assert.equal(stops.length >= 1, true, "A's link was stopped");
  assert.equal(b.link.status(), "live");
  assert.equal(a.link.status(), "live", "A follows B and learns its status");
  // ten minutes of B in use while A is hidden: a change on B's link reaches both
  made[1]!.onChange(11);
  await tick();
  assert.deepEqual(b.seen.changes.slice(-1), [11]);
  assert.deepEqual(a.seen.changes.slice(-1), [11]);
  // a hand-over ticks every tab once, for whatever happened while no socket was open
  assert.ok(a.seen.changes.includes(0) && b.seen.changes.includes(0), "both re-read after the hand-over");
  // the follower's frame goes out on the leader's socket while leadership changes again
  a.vis.show();
  await tick();
  assert.equal(made.length, 3, "A is in front again and leads");
  assert.equal(b.link.send({ t: "typing", chat: "c2" }), true);
  await tick();
  assert.deepEqual(sent, [{ t: "typing", chat: "c2" }]);
  assert.equal(a.seen.changes.filter((n) => n === 0).length, 2, "one tick per hand-over, not more");
});

test("a tab that starts in front of a tab that leads takes the socket at once, and a tab that starts hidden waits", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent, visibility(true));
  a.link.start();
  await tick();
  const c = tab(locks, channel, made, sent, visibility(false));
  c.link.start();
  await tick();
  assert.equal(made.length, 1, "a hidden newcomer does not take it");
  const d = tab(locks, channel, made, sent, visibility(true));
  d.link.start();
  await tick();
  assert.equal(made.length, 2, "a newcomer in front does");
});
