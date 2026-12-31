// The live provider: one capability call per name, watches, the no-sample rule, failures, streams (reconnect, ping, pinned address), session reads, no kept input, session.turns.
import test from "node:test";
import assert from "node:assert/strict";
import { DataError, NotAvailableError, createLiveProvider, gapsReport } from "./index.ts";
import { clock, fakeClient, tick } from "./fake-client.ts";
import type { LiveClient } from "./index.ts";

test("live get maps the name to one capability call, input in and answer out", async () => {
  const c = fakeClient();
  const p = createLiveProvider(
    c,
    {
      get: {
        "threads.list": {
          cap: "chats.list",
          input: (i) => ({ q: (i as { q: string }).q }),
          out: (a) => (a as { id: number }[]).map((x) => x.id),
        },
      },
    },
    clock(),
  );
  assert.deepEqual(await p.get("threads.list", { q: "x", extra: 1 }), [1]);
  assert.deepEqual(c.calls, [["chats.list", { q: "x" }]]);
  assert.deepEqual(p.gaps(), []);
});

test("live watch reads once, reads again on a change, and says nothing when the answer is the same", async () => {
  const c = fakeClient();
  const p = createLiveProvider(c, { get: { "threads.list": { cap: "chats.list" } } }, clock());
  const seen: unknown[] = [];
  const off = p.watch("threads.list", {}, (v) => seen.push(v));
  await tick();
  c.fire();
  await tick();
  assert.equal(seen.length, 1);
  c.answers["chats.list"] = [{ id: 1 }, { id: 2 }];
  c.fire();
  await tick();
  assert.equal(seen.length, 2);
  off();
  c.answers["chats.list"] = [];
  c.fire();
  await tick();
  assert.equal(seen.length, 2);
});

test("live watch keeps the last answer when a read fails, and records the failure in plain words", async () => {
  const c = fakeClient();
  c.sentence = () => "Couldn’t load your chats.";
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock());
  const seen: unknown[] = [];
  p.watch("q", {}, (v) => seen.push(v));
  await tick();
  delete c.answers["chats.list"];
  c.fire();
  await tick();
  assert.equal(seen.length, 1);
  assert.deepEqual(p.errors(), [{ name: "q", sentence: "Couldn’t load your chats." }]);
});

test("live watch hands over a map\x27s gone answer when the thing is no longer there", async () => {
  const c = fakeClient();
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list", gone: { gone: true } } } }, clock());
  const seen: unknown[] = [];
  p.watch("q", {}, (v) => seen.push(v));
  await tick();
  c.call = () => Promise.reject(Object.assign(new Error("no"), { code: "validation.not_found" }));
  c.fire();
  await tick();
  assert.deepEqual(seen.at(-1), { gone: true });
});

test("the live provider never answers from a sample: an unmapped read is null, an unmapped action is refused, both are gaps", async () => {
  const c = fakeClient();
  const p = createLiveProvider(c, { get: {} }, clock());
  assert.equal(await p.get("who.am"), null);
  await p.get("who.am");
  await assert.rejects(() => p.act("who.rename", { n: "x" }), NotAvailableError);
  const seen: unknown[] = [];
  p.watch("todos.list", {}, (v) => seen.push(v));
  await tick();
  assert.deepEqual(seen, [null]);
  assert.deepEqual(c.calls, []);
  assert.deepEqual(p.gaps(), [
    { name: "who.am", kind: "get", count: 2 },
    { name: "who.rename", kind: "act", count: 1 },
    { name: "todos.list", kind: "get", count: 1 },
  ]);
  assert.match(gapsReport(p), /get who\.am \(asked 2x, no answer\)/);
});

test("the live provider has no way to take a sample set at all", () => {
  assert.equal(createLiveProvider.length, 3);
});

test("live act is one call through the client; a failure reaches the surface as a DataError with a sentence", async () => {
  const c = fakeClient();
  c.sentence = () => "That chat is gone.";
  const p = createLiveProvider(
    c,
    { act: { "thread.send": { cap: "chats.send" }, "thread.bad": { cap: "chats.nope" } } },
    clock(),
  );
  c.answers["chats.send"] = { ok: true };
  assert.deepEqual(await p.act("thread.send", { text: "hi" }), { ok: true });
  assert.deepEqual(c.calls, [["chats.send", { text: "hi" }]]);
  await assert.rejects(
    () => p.act("thread.bad"),
    (e: unknown) =>
      e instanceof DataError && e.sentence === "That chat is gone." && e.code === "not_found" && e.traceId === "t1",
  );
});

test("session.me, session.space and session.principals answer from the client and follow its changes", async () => {
  const listeners = new Set<() => void>();
  let people = [{ id: "p1", name: "Mira" }];
  const c: LiveClient = {
    ...fakeClient(),
    session: {
      read: (k) => (k === "me" ? { id: "p1", name: "Mira" } : k === "space" ? { id: "s1", name: "Northwind" } : people),
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    },
  };
  const p = createLiveProvider(c, {}, clock());
  assert.deepEqual(await p.get("session.me"), { id: "p1", name: "Mira" });
  assert.deepEqual(await p.get("session.space"), { id: "s1", name: "Northwind" });
  const seen: unknown[] = [];
  p.watch("session.principals", {}, (v) => seen.push(v));
  await tick();
  people = [...people, { id: "p2", name: "Sam" }];
  for (const l of listeners) l();
  assert.equal(seen.length, 2);
  assert.deepEqual(p.gaps(), [], "built-in names are not gaps");
});

test("without a session in the client the session names are a gap, not invented", async () => {
  const p = createLiveProvider(fakeClient(), {}, clock());
  assert.equal(await p.get("session.me"), null);
  assert.deepEqual(p.gaps(), [{ name: "session.me", kind: "get", count: 1 }]);
});

test("session.turns gives a chat's turns as start, text with its new words, steps and end, from the app's registry; nothing else is read", async () => {
  const subs = new Set<() => void>();
  const store = (() => {
    let blocks: unknown[] = [];
    const ls = new Set<() => void>();
    return {
      set: (text: string) => {
        blocks = [{ kind: "p", key: "k", inline: [{ t: "text", v: text }] }];
        for (const l of ls) l();
      },
      s: {
        getSnapshot: () => ({ blocks, done: false }),
        subscribe: (l: () => void) => (ls.add(l), () => ls.delete(l)),
      },
    };
  })();
  const actLs = new Set<() => void>();
  let ver = 0;
  let stepsNow: { id: string; name: string; state: "live" | "done" | "failed" }[] = [];
  const turn = {
    turnId: "t1",
    agentId: "mira",
    state: "writing" as "writing" | "ended",
    messageId: null as string | null,
    store: store.s,
  };
  let list: (typeof turn)[] = [];
  const turns = {
    turnsOf: (thread: string) => (thread === "chat1" ? list : []),
    activityOf: () => ({
      get: () => ({ steps: stepsNow, version: ver }),
      subscribe: (l: () => void) => (actLs.add(l), () => actLs.delete(l)),
    }),
    subscribe: (l: () => void) => (subs.add(l), () => subs.delete(l)),
  };
  const p = createLiveProvider({ ...fakeClient(), turns }, {}, clock());
  const frames: { type: string; delta?: string; text?: string }[] = [];
  const states: string[] = [];
  const h = p.stream(
    "session.turns",
    { thread: "chat1" },
    { frame: (f) => frames.push(f), state: (s) => states.push(s) },
  );
  assert.deepEqual(frames, []);
  list = [turn];
  for (const l of subs) l();
  store.set("Version 3");
  store.set("Version 3 is");
  store.set("Version 3 is ready");
  stepsNow = [{ id: "s", name: "Reading", state: "live" }];
  ver = 1;
  for (const l of actLs) l();
  turn.state = "ended";
  turn.messageId = "m9";
  for (const l of subs) l();
  assert.deepEqual(
    frames.map((f) => (f.type === "text" ? `text:${f.delta}` : f.type)),
    ["start", "text:Version 3", "text: is", "text: ready", "step", "end"],
  );
  assert.deepEqual(frames.at(-1), { type: "end", turnId: "t1", messageId: "m9" });
  assert.equal(frames.at(-3).text, "Version 3 is ready");
  assert.equal(JSON.stringify(frames).includes("thinking"), false);
  h.close();
  assert.equal(states.at(0), "open");
  assert.equal(states.at(-1), "closed");
  assert.equal(subs.size, 0);
});

test("session.turns is unavailable and a gap when the client has no turns", () => {
  const live = createLiveProvider(fakeClient(), {}, clock());
  const states: string[] = [];
  live.stream("session.turns", { thread: "c" }, { frame: () => undefined, state: (s) => states.push(s) });
  assert.deepEqual(states, ["unavailable"]);
  assert.deepEqual(live.gaps(), [{ name: "session.turns", kind: "stream", count: 1 }]);
});

test("when the server cannot be reached the person reads a sentence, not the browser's words", async () => {
  const c = fakeClient();
  c.call = async () => { throw new TypeError("Failed to fetch"); };
  const p = createLiveProvider(c, { act: { a: { cap: "chat.post" } } }, clock());
  await assert.rejects(p.act("a", {}), (e: unknown) => e instanceof DataError && e.sentence === "Couldn’t reach Vyre. Check your connection and try again.");
});

test("a fault in our own code is not said to be the person's connection", async () => {
  const c = fakeClient();
  const p = createLiveProvider(c, { act: { a: { cap: "chat.post", input: () => (undefined as unknown as { x: { y: string } }).x.y } } }, clock());
  await assert.rejects(p.act("a", {}), (e: unknown) => e instanceof DataError && e.code !== "network" && !/reach|connection/i.test(e.sentence));
});

test("a watch on what the person set up stays quiet when only work moved, after it has an answer", async () => {
  const c = fakeClient();
  c.answers["connections.list"] = [];
  const p = createLiveProvider(c, { get: { a: { cap: "connections.list" }, b: { cap: "chats.list" } } }, clock());
  p.watch("a", {}, () => undefined);
  p.watch("b", {}, () => undefined);
  await tick();
  c.calls.length = 0;
  c.fire(true);
  await tick();
  assert.deepEqual(c.calls.map((x) => x[0]), ["chats.list"]);
  c.calls.length = 0;
  c.fire();
  await tick();
  assert.deepEqual(c.calls.map((x) => x[0]).sort(), ["chats.list", "connections.list"]);
});

test("the count of new messages follows other people's messages, which arrive as work", async () => {
  const c = fakeClient();
  c.answers["spaces.switcher"] = { unread: 0 };
  const p = createLiveProvider(c, { get: { n: { cap: "spaces.switcher" } } }, clock());
  p.watch("n", {}, () => undefined);
  await tick();
  c.calls.length = 0;
  c.fire(true);
  await tick();
  assert.deepEqual(c.calls.map((x) => x[0]), ["spaces.switcher"]);
});

test("a change from others re-reads a list at most once in its quiet time, and a person\x27s own action at once", async () => {
  const c = fakeClient();
  const t = clock();
  c.changes.quietMs = { "chats.list": 5000 };
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, t);
  const off = p.watch("q", {}, () => undefined);
  await tick();
  t.advance(1000);
  c.fire();
  c.fire();
  c.fire();
  await tick();
  assert.equal(c.calls.length, 1, "inside the quiet time nothing is asked");
  t.advance(4000);
  await tick();
  assert.equal(c.calls.length, 2, "one read when the time is up, for all three changes");
  t.advance(100);
  c.fire(false, true);
  await tick();
  assert.equal(c.calls.length, 3, "the person\x27s own action does not wait");
  c.fire();
  off();
  t.advance(10_000);
  await tick();
  assert.equal(c.calls.length, 3, "nothing is asked after the watch ended");
});

test("a line typed in a terminal re-reads no list with a quiet time, however old it is; the next change of anybody does", async () => {
  const c = fakeClient();
  const t = clock();
  c.answers["terminal.read"] = "";
  c.changes.quietMs = { "chats.list": 5000 };
  const p = createLiveProvider(c, { get: { list: { cap: "chats.list" }, output: { cap: "terminal.read" } } }, t);
  p.watch("list", {}, () => undefined);
  p.watch("output", {}, () => undefined);
  await tick();
  t.advance(60_000);
  c.calls.length = 0;
  c.fire(true, false, true);
  await tick();
  assert.deepEqual(c.calls.map((x) => x[0]), ["terminal.read"]);
  c.calls.length = 0;
  c.fire(true);
  await tick();
  assert.deepEqual(c.calls.map((x) => x[0]).sort(), ["chats.list", "terminal.read"]);
});

test("a watch shows what this device saved at once, then what the Space says", async () => {
  const c = fakeClient();
  c.recall = (cap: string) => (cap === "chats.list" ? [{ id: "saved" }] : undefined);
  const seen: unknown[] = [];
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock());
  p.watch("q", {}, (v) => seen.push(v));
  await tick();
  assert.deepEqual(seen, [[{ id: "saved" }], [{ id: 1 }]]);
});

test("a saved answer the Space refuses is taken off the screen", async () => {
  const c = fakeClient();
  c.recall = () => ({ secret: true });
  c.refused = () => true;
  delete c.answers["chats.list"];
  const seen: unknown[] = [];
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock());
  p.watch("q", {}, (v) => seen.push(v));
  await tick();
  assert.deepEqual(seen, [{ secret: true }, null]);
});

test("a saved answer stays when the Space only could not be reached", async () => {
  const c = fakeClient();
  c.recall = () => ["saved"];
  c.refused = () => false;
  delete c.answers["chats.list"];
  const seen: unknown[] = [];
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, clock());
  p.watch("q", {}, (v) => seen.push(v));
  await tick();
  assert.deepEqual(seen, [["saved"]]);
});

const failing = (kind: string): Error => {
  if (kind === "network") return new TypeError("Failed to fetch");
  const [status, code = "internal.unexpected"] = kind.split(" ");
  return Object.assign(new Error("no"), { status: Number(status), code });
};

// 25 Dec 2026, checker: a server that restarts, or a page of the proxy in front of it, lost five reads in a row, and the new message never came.
for (const kind of ["network", "502", "503", "504"])
  test(`a watched read lost on the way (${kind}) is asked again, slower each time, until it is answered; a closed page asks nothing more`, async () => {
    const c = fakeClient();
    const t = clock();
    const p = createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, t);
    const at: number[] = [];
    let up = false;
    c.call = async () => {
      at.push(t.now());
      if (up) return ["here"];
      throw failing(kind);
    };
    const run = async (seconds: number): Promise<void> => {
      for (let i = 0; i < seconds; i++) {
        t.advance(1000);
        await tick();
      }
    };
    const seen: unknown[] = [];
    const off = p.watch("q", {}, (v) => seen.push(v));
    await tick();
    await run(60);
    assert.deepEqual(at.slice(1).map((x, i) => (x - at[i]!) / 1000), [2, 4, 8, 10, 10, 10, 10]);
    up = true;
    await run(10);
    assert.deepEqual(seen, [["here"]]);
    const answered = at.length;
    await run(60);
    assert.equal(at.length, answered, "an answered read asks no more");
    // a later loss starts quickly again
    up = false;
    c.fire();
    await tick();
    await run(2);
    assert.equal(at.length, answered + 2);
    off();
    await run(60);
    assert.equal(at.length, answered + 2, "a closed page asks nothing more");
  });

test("a watched read the Space answered with a no, or with a service that is down, is asked once", async () => {
  for (const kind of ["403 authz.denied", "500", "502 provider.unavailable", "504 timeout.provider"]) {
    const c = fakeClient();
    const t = clock();
    let asked = 0;
    c.call = async () => {
      asked++;
      throw failing(kind);
    };
    createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, t).watch("q", {}, () => {});
    await tick();
    t.advance(60_000);
    await tick();
    assert.equal(asked, 1, kind);
  }
});

test("a change that comes while a lost read waits for its next try is read at its own, sooner time", async () => {
  const c = fakeClient();
  const t = clock();
  c.changes.held = () => 500;
  let asked = 0;
  c.call = async () => {
    asked++;
    throw failing("network");
  };
  createLiveProvider(c, { get: { q: { cap: "chats.list" } } }, t).watch("q", {}, () => {});
  await tick();
  c.fire();
  t.advance(500);
  await tick();
  assert.equal(asked, 2);
});

test("a peek answers from this device alone, and gives nothing when a part was never saved", async () => {
  const c = fakeClient();
  c.recall = (cap: string) => (cap === "chats.list" ? [{ id: "saved" }] : undefined);
  const p = createLiveProvider(c, { get: { q: { cap: "chats.list" }, more: { cap: "chats.list", out: async (a, _i, _also, call) => [a, await call!("chats.get", {})] } } }, clock());
  assert.deepEqual(await p.peek!("q", {}), [{ id: "saved" }]);
  assert.equal(await p.peek!("more", {}), undefined);
  assert.equal(c.calls.length, 0);
});

test("a server error between a lost read and the next answer still says the server is back", async () => {
  const c = fakeClient();
  c.answers["chats.list"] = [{ id: 1 }];
  const call = c.call.bind(c);
  let mode: "ok" | "lost" | "internal" = "ok";
  c.call = (async (...a: Parameters<typeof call>) => {
    if (mode === "lost") throw new TypeError("Failed to fetch");
    if (mode === "internal") throw Object.assign(new Error("internal"), { code: "internal", status: 500 });
    return call(...a);
  }) as typeof c.call;
  const p = createLiveProvider(c, { get: { "phone.thread": { cap: "chats.list" } } }, clock());
  let answers = 0;
  const off = p.watch("phone.thread", {}, () => { answers++; });
  await tick();
  assert.equal(answers, 1);
  mode = "lost";
  c.fire();
  await tick();
  assert.equal(answers, 1, "the lost read kept the screen silent");
  mode = "internal";
  c.fire();
  await tick();
  assert.equal(answers, 1, "the server error kept the screen silent");
  mode = "ok";
  c.fire();
  await tick();
  off();
  assert.equal(answers, 2, "the screen hears nothing when the server is back after an error");
});
