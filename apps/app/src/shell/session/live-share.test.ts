// Tabs of one browser share one live link (live-share.ts): one leader holds the socket, the others follow, and the lock passes on when the leader's tab goes.
import test from "node:test";
import assert from "node:assert/strict";
import { createSharedLiveLink } from "./live-share.ts";
import type { LockApi, TabChannel } from "./live-share.ts";
import type { LiveLink, LiveLinkOptions, LiveStatus } from "./live.ts";

/** navigator.locks: exclusive, queued in order, released when the holder's promise settles; a request can be cancelled while it waits. */
function fakeLocks(): LockApi {
  const queue = new Map<string, { run: () => void }[]>();
  const held = new Set<string>();
  const next = (name: string): void => {
    if (held.has(name)) return;
    const w = queue.get(name)?.shift();
    if (w) w.run();
  };
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const w = {
          run: () => {
            held.add(name);
            void callback().finally(() => {
              held.delete(name);
              resolve(undefined);
              next(name);
            });
          },
        };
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

function tab(locks: LockApi, channel: (n: string) => TabChannel, made: LiveLinkOptions[], sent: unknown[]) {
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
  return { link, seen };
}

test("two tabs of one device open one link: the second follows the first, hears its changes, turns and typing, and its typing goes out through the leader", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent);
  const b = tab(locks, channel, made, sent);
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
  const b = tab(locks, channel, made, sent);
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
  assert.deepEqual(b.seen.changes, [9]);
  b.link.stop();
  assert.equal(b.link.status(), "offline");
});

test("a tab stopped before it ever led leaves the queue and makes no link", async () => {
  const locks = fakeLocks(),
    channel = fakeChannels();
  const made: LiveLinkOptions[] = [],
    sent: unknown[] = [];
  const a = tab(locks, channel, made, sent);
  const b = tab(locks, channel, made, sent);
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
