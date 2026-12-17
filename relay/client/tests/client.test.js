// from vyre 0.6.9 relay/client/client.test.js@ac3c665d5
// @ts-check
// The client's connection over an in-memory relay (testing.js), with node:test's fake timers:
// reconnect and backoff, keepalive and stalls, hidden pages, the Idempotency-Key retry, SSE
// resume and dedupe, and the pairing URL.
import test from "node:test";
import assert from "node:assert/strict";
import { connect, sameRelay, deviceKey } from "../client.js";
import { webCrypto, memoryKeyStore } from "../webcrypto.js";
import { crypto as webcryptoProvider, memoryBox, serveWith, reply, settleUntil as settle, ROUTE } from "./box.js";

const BOX = await webcryptoProvider.generateKeyPair();
const memoryBoxK = (o) => memoryBox({ box: BOX, ...o });
import { base64url, base32, utf8 } from "../bytes.js";

const crypto = webCrypto();

function visible() {
  let hidden = false;
  const fns = new Set();
  return {
    hidden: () => hidden,
    on(fn) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
    set(h) {
      hidden = h;
      for (const f of fns) f();
    },
  };
}

function setup(t, world, extra = {}) {
  const vis = visible();
  const conn = connect({
    relay: "ws://relay.test",
    route: ROUTE,
    box: base64url(world.box.publicKey),
    keyStore: memoryKeyStore(),
    crypto,
    WebSocket: world.WebSocket,
    visibility: vis,
    random: () => 0.5,
    ...extra,
  });
  const states = [];
  conn.onstate = (s) => states.push(s);
  t.after(() => conn.close());
  return { conn, vis, states };
}

test("client: one device key per store for the run, even when the store never gives it back (the Mac app's WKWebView) or two dials ask at once", async () => {
  let made = 0;
  const counting = {
    ...crypto,
    generateKeyPair: async () => {
      made++;
      return crypto.generateKeyPair();
    },
  };
  const forgets = {
    async get() {
      return null;
    },
    async set() {},
  };
  const [a, b] = await Promise.all([
    deviceKey({ keyStore: forgets, crypto: counting }),
    deviceKey({ keyStore: forgets, crypto: counting }),
  ]);
  const c = await deviceKey({ keyStore: forgets, crypto: counting });
  assert.equal(made, 1);
  assert.deepEqual([b.publicKey, c.publicKey], [a.publicKey, a.publicKey]);
  // a store that holds a key is the one that counts: a key it is given later is what the next dial uses
  const kept = memoryKeyStore();
  const first = await deviceKey({ keyStore: kept, crypto });
  const other = await crypto.generateKeyPair();
  await kept.set(other);
  assert.deepEqual((await deviceKey({ keyStore: kept, crypto })).publicKey, other.publicKey);
  assert.notDeepEqual(first.publicKey, other.publicKey);
  // a make that failed is not kept: the next dial tries again
  const broken = {
    async get() {
      return null;
    },
    async set() {
      throw new Error("disk full");
    },
  };
  await assert.rejects(() => deviceKey({ keyStore: broken, crypto }), /disk full/);
  await assert.rejects(() => deviceKey({ keyStore: broken, crypto }), /disk full/);
});

test("client: reconnects with backoff and a fresh handshake each time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const world = memoryBoxK({ serve: serveWith((s, h) => reply(s, 200, { path: h.path })) });
  const { conn, states } = setup(t, world);
  await settle(() => conn.state === "open");
  const hash1 = Buffer.from(/** @type {any} */ (conn.channel).hash).toString("hex");
  world.down = true;
  world.sockets.at(-1).drop(1006);
  await settle(() => conn.state === "offline");
  // 1 s, then 2 s, then 4 s: each attempt fails while the relay is down.
  t.mock.timers.tick(999);
  await settle();
  assert.equal(world.dials, 1);
  t.mock.timers.tick(1);
  await settle(() => world.dials === 2);
  t.mock.timers.tick(1999);
  await settle();
  assert.equal(world.dials, 2);
  world.down = false;
  t.mock.timers.tick(1);
  await settle(() => conn.state === "open");
  assert.equal(world.dials, 3);
  assert.notEqual(Buffer.from(/** @type {any} */ (conn.channel).hash).toString("hex"), hash1, "a new session");
  assert.equal((await (await conn.fetch("/v1/health")).json()).path, "/v1/health");
  assert.deepEqual(states.filter((s, i) => s !== states[i - 1]).slice(0, 3), ["open", "offline", "connecting"]);
});

test("client: backoff caps at 60 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const world = memoryBoxK({ serve: () => {} });
  world.down = true;
  const { conn } = setup(t, world);
  await settle(() => world.dials === 1 && conn.state === "offline");
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(60_000);
    await settle(() => world.dials === i + 2);
  }
  const before = world.dials;
  t.mock.timers.tick(59_999);
  await settle();
  assert.equal(world.dials, before, "no attempt sooner than 60 s");
  t.mock.timers.tick(1);
  await settle(() => world.dials === before + 1);
});

test("client: pings at most every 60 s; two missed pongs are a stall and it reconnects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const world = memoryBoxK({ serve: () => {} });
  const { conn } = setup(t, world);
  await settle(() => conn.state === "open");
  const ws = world.sockets[0];
  t.mock.timers.tick(59_999);
  await settle();
  assert.equal(ws.pings, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(ws.pings, 1);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(ws.pings, 2);
  assert.equal(conn.state, "open", "answered pings keep it open");
  world.pong = false;
  t.mock.timers.tick(60_000);
  await settle(); // ping 3 goes unanswered
  t.mock.timers.tick(60_000);
  await settle(); // one missed; ping 4
  assert.equal(conn.state, "open");
  t.mock.timers.tick(60_000);
  await settle(() => conn.state !== "open"); // two missed: a stall
  assert.equal(ws.readyState, 3);
  world.pong = true;
  t.mock.timers.tick(1000);
  await settle(() => conn.state === "open");
  assert.equal(world.dials, 2);
});

test("client: nothing keeps alive or reconnects while hidden; coming back reconnects at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const world = memoryBoxK({ serve: () => {} });
  const { conn, vis } = setup(t, world);
  await settle(() => conn.state === "open");
  vis.set(true);
  t.mock.timers.tick(300_000);
  await settle();
  assert.equal(world.sockets[0].pings, 0, "no keepalive while hidden");
  world.sockets[0].drop(1006);
  await settle(() => conn.state === "offline");
  t.mock.timers.tick(600_000);
  await settle();
  assert.equal(world.dials, 1, "no reconnect while hidden");
  vis.set(false);
  await settle(() => conn.state === "open");
  assert.equal(world.dials, 2);
});

test("client: a POST whose response was lost is sent once more on the next channel, with the same Idempotency-Key", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const keys = [];
  let drops = 1;
  const world = memoryBoxK({
    serve: serveWith((s, h, body) => {
      keys.push([h.method, h.headers["idempotency-key"] ?? null, body.toString()]);
      if (h.method === "POST" && drops-- > 0) {
        world.sockets.at(-1).drop(1006);
        return;
      }
      reply(s, 200, { ok: true });
    }),
  });
  const { conn } = setup(t, world);
  await settle(() => conn.state === "open");
  const pending = conn.fetch("/v1/tools/notes.add", {
    method: "POST",
    body: JSON.stringify({ text: "Northwind Bakery order" }),
    headers: { "content-type": "application/json" },
  });
  await settle(() => conn.state === "offline");
  t.mock.timers.tick(1000);
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(keys.length, 2);
  assert.match(String(keys[0][1]), /^[0-9a-f-]{36}$/);
  assert.equal(keys[1][1], keys[0][1], "the retry carries the same key");
  assert.equal(keys[1][2], keys[0][2], "and the same body");
  // A key the caller chose is kept; a GET gets none.
  await (await conn.fetch("/x", { method: "PUT", headers: { "Idempotency-Key": "kit-1" } })).text();
  await (await conn.fetch("/y")).text();
  assert.deepEqual(
    keys.slice(2).map((k) => k[1]),
    ["kit-1", null],
  );
  // Only once: a second loss is the caller's to handle.
  drops = 2;
  const twice = conn.fetch("/v1/tools/notes.add", { method: "POST", body: "{}" });
  twice.catch(() => {});
  await settle(() => conn.state === "offline");
  t.mock.timers.tick(1000);
  await settle(() => conn.state === "offline" && world.dials === 3);
  await assert.rejects(twice, /connection lost/);
});

test("client: an event stream resumes with Last-Event-ID after a drop and drops replayed ids", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const opens = [];
  /** @type {any} */
  let live = null;
  const world = memoryBoxK({
    serve: serveWith((s, h) => {
      opens.push(h.headers["last-event-id"] ?? null);
      s.ch.respond(s, { status: 200, headers: { "content-type": "text/event-stream" } });
      s.write(Buffer.from(": open\n\n"));
      // A server that replays one event too many on resume: the client must drop it.
      if (h.headers["last-event-id"] === "2")
        s.write(Buffer.from('id: 2\nevent: note\ndata: {"n":2}\n\nid: 3\nevent: note\ndata: {"n":3}\n\n'));
      live = s;
    }),
  });
  const { conn } = setup(t, world);
  const got = [];
  const ev = conn.events("/v1/events/stream", { onEvent: (e) => got.push([e.id, e.event, JSON.parse(e.data).n]) });
  await settle(() => live !== null);
  live.write(Buffer.from('id: 1\nevent: note\ndata: {"n":1}\n\nid: 2\nevent: note\n'));
  live.write(Buffer.from('data: {"n":2}\n\n'));
  await settle(() => got.length === 2);
  world.sockets.at(-1).drop(1006);
  live = null;
  await settle(() => conn.state === "offline");
  t.mock.timers.tick(2000); // the reconnect at 1 s, the stream's retry at 2 s
  await settle(() => got.length === 3);
  assert.deepEqual(opens, [null, "2"]);
  assert.deepEqual(got, [
    ["1", "note", 1],
    ["2", "note", 2],
    ["3", "note", 3],
  ]);
  assert.equal(ev.lastEventId, "3");
  ev.close();
});

test("client: 45 s without a byte is a dead stream; it reopens from the cursor", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const opens = [];
  /** @type {any} */
  let live = null;
  const world = memoryBoxK({
    serve: serveWith((s, h) => {
      opens.push(h.headers["last-event-id"] ?? null);
      s.ch.respond(s, { status: 200, headers: { "content-type": "text/event-stream" } });
      s.write(Buffer.from("id: 7\ndata: x\n\n"));
      live = s;
    }),
  });
  const { conn } = setup(t, world);
  const got = [];
  conn.events("/v1/events/stream", { onEvent: (e) => got.push(e.id) });
  await settle(() => got.length === 1);
  t.mock.timers.tick(45_000);
  await settle();
  assert.equal(opens.length, 1);
  t.mock.timers.tick(2000); // the stream's retry hint
  await settle(() => opens.length === 2);
  assert.deepEqual(opens, [null, "7"]);
  assert.deepEqual(got, ["7"], "the replayed id is dropped");
});

test("client: a refused device learns why and keeps retrying quietly", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const world = memoryBoxK({
    serve: () => {},
    admit: async () => {
      throw new Error("not a paired device");
    },
  });
  const { conn } = setup(t, world);
  await settle(() => conn.lastError !== null);
  assert.match(String(conn.lastError?.message), /not a paired device/);
  assert.equal(conn.state, "offline");
});

test("client: a relay named inside a record must be the relay that served it: same scheme and host, nothing else in it", () => {
  assert.equal(sameRelay("wss://relay.vyre.run", "wss://relay.vyre.run"), true);
  assert.equal(sameRelay("wss://relay.vyre.run/", "wss://relay.vyre.run/"), true);
  assert.equal(sameRelay("ws://127.0.0.1:9", "ws://127.0.0.1:9"), true, "a local relay in a test");
  for (const bad of [
    "wss://evil.example",
    "wss://relay.vyre.run.evil.example",
    "wss://relay.vyre.run@evil.example",
    "wss://user:pw@relay.vyre.run",
    "wss://relay.vyre.run/path",
    "wss://relay.vyre.run?x=1",
    "wss://relay.vyre.run#x",
    "ws://relay.vyre.run",
    "https://relay.vyre.run",
    "relay.vyre.run",
    "",
  ]) {
    assert.equal(sameRelay(bad, "wss://relay.vyre.run"), false, bad);
  }
  assert.equal(sameRelay("wss://relay.vyre.run", "ws://relay.vyre.run"), false, "the scheme must match too");
});

test("client: base32 is RFC 4648 lowercase without padding (the alphabet the box uses for route ids and fingerprints)", () => {
  for (const [text, want] of [
    ["", ""],
    ["f", "my"],
    ["fo", "mzxq"],
    ["foo", "mzxw6"],
    ["foob", "mzxw6yq"],
    ["fooba", "mzxw6ytb"],
    ["foobar", "mzxw6ytboi"],
  ]) {
    assert.equal(base32(utf8(text)), want, text);
  }
});

test("client: a request the box holds is not cut while the box answers the channel's ping; a box that went silent ends the channel and the request is sent once more", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  let served = 0;
  const world = memoryBoxK({
    serve: serveWith((s, h) => {
      served++;
      if (served === 1) return; // held: no head, for as long as the test wants
      reply(s, 200, { second: true });
    }),
  });
  const { conn } = setup(t, world);
  await settle(() => conn.state === "open");
  const asked = [];
  const ch = conn.channel;
  const ping = ch.ping.bind(ch);
  ch.ping = () => (asked.push(ch.now()), ping());
  const pending = conn.fetch("/v1/engine/complete", { method: "POST", body: "{}" });
  let answered = false;
  pending.then(
    () => (answered = true),
    () => {},
  );
  await settle(() => served === 1);
  // 40 s of a held request, the box answering the channel's pings: nothing is cut, the same channel
  for (let i = 0; i < 40; i++) {
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(conn.state, "open");
  assert.equal(world.dials, 1, "no new dial");
  assert.ok(asked.length >= 1, "the quiet channel asked the box");
  assert.equal(answered, false);
  // the box stops answering altogether (its frames no longer arrive): after 45 s of silence the channel is dead and the request goes again on a new one
  const boxSide = world.channels[0];
  boxSide.frame = () => {};
  for (let i = 0; i < 60 && world.dials < 2; i++) {
    t.mock.timers.tick(1000);
    await settle();
  }
  t.mock.timers.tick(2000);
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(world.dials, 2);
  assert.deepEqual(await res.json(), { second: true });
});

test("client: the second try of a request that lost its channel waits for a dial no longer than dialMs, and says it was the dial", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const world = memoryBoxK({
    serve: serveWith(() => {
      world.sockets.at(-1).drop(1006); // the channel is lost with the request on it
    }),
  });
  const { conn } = setup(t, world);
  await settle(() => conn.state === "open");
  world.down = true; // no dial succeeds from now on
  const pending = conn.fetch("/v1/x", { dialMs: 8000 });
  const outcome = pending.then(
    () => "answered",
    (e) => e,
  );
  await settle(() => conn.state !== "open");
  t.mock.timers.tick(8001);
  const e = await outcome;
  assert.equal(/** @type {any} */ (e).dial, true);
});

test("client: a socket's close code and reason cross the end frame in both directions, and a plain end is still a 1000", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  /** @type {any[]} */ const streams = [];
  const world = memoryBoxK({
    serve: (channel) => {
      channel.onstream = (s) => {
        streams.push(s);
        s.onend = (/** @type {Uint8Array} */ p) => {
          s.endPayload = p;
        };
        channel.respond(s, { status: 101 });
      };
    },
  });
  const { conn } = setup(t, world);
  await settle(() => conn.state === "open");
  // the box ends its socket with a code and a reason: the page sees them
  const a = conn.socket("/sync/v1/ws?x");
  const closes = [];
  a.onclose = (e) => closes.push([e.code, e.reason]);
  await settle(() => a.readyState === 1 && streams.length === 1);
  streams[0].end(utf8(JSON.stringify({ code: 4000, reason: "replaced by a newer connection from this device" })));
  await settle(() => closes.length === 1);
  assert.deepEqual(closes[0], [4000, "replaced by a newer connection from this device"]);
  // a plain end (an older box) is a normal close
  const b = conn.socket("/sync/v1/ws?y");
  b.onclose = (e) => closes.push([e.code, e.reason]);
  await settle(() => b.readyState === 1 && streams.length === 2);
  streams[1].end();
  await settle(() => closes.length === 2);
  assert.deepEqual(closes[1], [1000, ""]);
  // the page closes with its own code and reason: the box's end frame carries them
  const c = conn.socket("/sync/v1/ws?z");
  await settle(() => c.readyState === 1 && streams.length === 3);
  c.close(4001, "request limit");
  await settle(() => streams[2].endPayload !== undefined);
  assert.deepEqual(JSON.parse(Buffer.from(streams[2].endPayload).toString()), { code: 4001, reason: "request limit" });
  // a code only the platform may use is a plain end
  const d = conn.socket("/sync/v1/ws?w");
  await settle(() => d.readyState === 1 && streams.length === 4);
  d.close(1006, "gone");
  await settle(() => streams[3].endPayload !== undefined);
  assert.equal(streams[3].endPayload.length, 0);
});
