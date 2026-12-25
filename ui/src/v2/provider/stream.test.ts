// Live streams: a ticket and a socket on the Space's own address, reconnect with backoff, keep-alive, the pinned address, and that an action's input leaves no trace.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { DataError, NotAvailableError, createLiveProvider } from "./index.ts";
import { clock, fakeClient, tick } from "./fake-client.ts";
import { pinnedSocketUrl } from "./live.ts";
import type { LiveClient, SocketLike } from "./index.ts";

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: unknown[] = [];
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(d: string | ArrayBuffer): void {
    this.sent.push(d);
  }
  close(): void {
    this.closed = true;
  }
}

function streamSetup(extra: object = {}) {
  const c = fakeClient();
  const clk = createTestClock();
  const socks: FakeSocket[] = [];
  let ticket = 0;
  c.answers["view.ticket"] = null;
  const client: LiveClient = {
    ...c,
    baseUrl: "https://space.example/",
    call: async (cap, input) => {
      if (cap === "view.ticket") return { path: `/live/x?t=${++ticket}`, input };
      return c.call(cap, input);
    },
    socket: (url) => {
      const s = new FakeSocket(url);
      socks.push(s);
      return s;
    },
  };
  const p = createLiveProvider(
    client,
    { stream: { view: { cap: "view.ticket", path: (a) => (a as { path: string }).path, ...extra } } },
    clk,
  );
  const frames: unknown[] = [];
  const states: string[] = [];
  const h = p.stream("view", { id: 1 }, { frame: (f) => frames.push(f), state: (s) => states.push(s) });
  return { p, h, clk, socks, frames, states };
}

test("a live stream gets a ticket, opens a socket on the Space's address as ws, and passes parsed frames", async () => {
  const s = streamSetup();
  await tick();
  assert.equal(s.socks[0]!.url, "wss://space.example/live/x?t=1");
  s.socks[0]!.onopen?.();
  s.socks[0]!.onmessage?.({ data: '{"a":1}' });
  s.socks[0]!.onmessage?.({ data: "plain" });
  assert.deepEqual(s.frames, [{ a: 1 }, "plain"]);
  s.h.send({ click: [1, 2] });
  assert.deepEqual(s.socks[0]!.sent, ['{"click":[1,2]}']);
  s.h.close();
  assert.equal(s.socks[0]!.closed, true);
  assert.deepEqual(s.states, ["connecting", "open", "closed"]);
});

test("a dropped stream reconnects with growing waits on the clock and a fresh ticket each time", async () => {
  const s = streamSetup();
  await tick();
  s.socks[0]!.onopen?.();
  s.socks[0]!.onclose?.();
  assert.equal(s.states.at(-1), "reconnecting");
  s.clk.advance(499);
  await tick();
  assert.equal(s.socks.length, 1);
  s.clk.advance(1);
  await tick();
  assert.equal(s.socks.length, 2);
  assert.match(s.socks[1]!.url, /t=2$/);
  s.socks[1]!.onclose?.();
  s.clk.advance(999);
  await tick();
  assert.equal(s.socks.length, 2);
  s.clk.advance(1);
  await tick();
  assert.equal(s.socks.length, 3);
  s.socks[2]!.onopen?.();
  assert.equal(s.states.at(-1), "open");
  s.h.close();
  s.clk.advance(60000);
  await tick();
  assert.equal(s.socks.length, 3, "a closed stream never reconnects");
});

test("a stream pings on the clock and treats twice that long without a frame as a dead link", async () => {
  const s = streamSetup({ ping: { everyMs: 1000, message: { ping: 1 } } });
  await tick();
  s.socks[0]!.onopen?.();
  s.clk.advance(1000);
  assert.deepEqual(s.socks[0]!.sent, ['{"ping":1}']);
  s.socks[0]!.onmessage?.({ data: "{}" });
  s.clk.advance(1000);
  s.clk.advance(1000);
  assert.equal(s.socks[0]!.closed, false, "a frame was heard within twice the interval");
  s.clk.advance(1000);
  assert.equal(s.socks[0]!.closed, true);
  assert.equal(s.states.at(-1), "reconnecting");
});

test("an unmapped stream says unavailable and is a gap", () => {
  const p = createLiveProvider(fakeClient(), {}, clock());
  const states: string[] = [];
  const h = p.stream("nope", {}, { frame: () => undefined, state: (s) => states.push(s) });
  h.send(1);
  h.close();
  assert.deepEqual(states, ["unavailable"]);
  assert.deepEqual(p.gaps(), [{ name: "nope", kind: "stream", count: 1 }]);
});

test("the socket address is pinned to the Space's own host over wss; ws only on this machine", () => {
  const base = "https://space.example";
  assert.equal(pinnedSocketUrl(base, "/live/x?t=1"), "wss://space.example/live/x?t=1");
  assert.equal(pinnedSocketUrl(base, "https://space.example/live/x"), "wss://space.example/live/x");
  assert.equal(pinnedSocketUrl(base, "wss://space.example:443/live/x"), "wss://space.example/live/x");
  for (const bad of [
    "wss://evil.example/live/x",
    "https://evil.example/live/x",
    "ws://space.example/live/x",
    "http://space.example/live/x",
    "wss://space.example.evil.example/x",
    "wss://evil.example@space.example/x",
    "wss://user:pw@space.example/x",
    "wss://space.example:8443/x",
    "ftp://space.example/x",
    "javascript:alert(1)",
    "",
  ])
    assert.equal(pinnedSocketUrl(base, bad), null, bad);
  assert.equal(pinnedSocketUrl(undefined, "/live/x"), null);
  assert.equal(pinnedSocketUrl("http://127.0.0.1:7777", "/live/x"), "ws://127.0.0.1:7777/live/x");
  assert.equal(pinnedSocketUrl("http://localhost:3000", "/live/x"), "ws://localhost:3000/live/x");
  assert.equal(pinnedSocketUrl("http://space.example", "/live/x"), null, "cleartext to a real host is refused");
});

test("a ticket that names another host opens no socket and says unavailable", async () => {
  const s = streamSetup({ path: () => "wss://evil.example/steal" });
  await tick();
  assert.equal(s.socks.length, 0);
  assert.equal(s.states.at(-1), "unavailable");
  assert.deepEqual(s.p.errors(), [{ name: "view", sentence: "This connection was refused." }]);
});

test("an action's input leaves no trace: not in the call log, the errors, the gaps, the error it raises or what a stream sent", async () => {
  const KEY = "sk-live-FAKE-KEY-0123456789";
  const c = fakeClient();
  c.sentence = () => "That did not save.";
  const p = createLiveProvider(
    c,
    { act: { "vault.save": { cap: "vault.nope" }, "vault.ok": { cap: "chats.send" } } },
    clock(),
  );
  c.answers["chats.send"] = { ok: true };
  await p.act("vault.ok", { key: KEY });
  let raised: unknown;
  await p.act("vault.save", { key: KEY }).catch((e: unknown) => (raised = e));
  await assert.rejects(() => p.act("vault.unmapped", { key: KEY }), NotAvailableError);
  const out = JSON.stringify([p.calls(), p.errors(), p.gaps()]);
  assert.equal(out.includes(KEY), false);
  const e = raised as DataError;
  assert.equal(`${e.message} ${e.sentence} ${e.stack ?? ""}`.includes(KEY), false);
  const s = streamSetup();
  await tick();
  s.socks[0]!.onopen?.();
  s.h.send({ key: KEY });
  assert.equal(JSON.stringify(s.p.calls()).includes(KEY), false);
});

test("a ticket that goes in the first message is sent as soon as the socket opens, a new one each time; a refusal makes the next try wait longer", async () => {
  let n = 0;
  const s = streamSetup({ path: () => "/live/x", hello: () => ({ t: "hello", ticket: `k${++n}` }) });
  await tick();
  assert.equal(s.socks[0]!.url, "wss://space.example/live/x");
  s.socks[0]!.onopen?.();
  assert.deepEqual(s.socks[0]!.sent, ['{"t":"hello","ticket":"k1"}']);
  s.socks[0]!.onmessage?.({ data: '{"t":"refused"}' });
  s.socks[0]!.onclose?.();
  s.clk.advance(500);
  await tick();
  assert.equal(s.socks.length, 2);
  s.socks[1]!.onopen?.();
  assert.deepEqual(s.socks[1]!.sent, ['{"t":"hello","ticket":"k2"}']);
  s.socks[1]!.onmessage?.({ data: '{"t":"refused"}' });
  s.socks[1]!.onclose?.();
  s.clk.advance(999);
  await tick();
  assert.equal(s.socks.length, 2, "the second wait is longer");
  s.clk.advance(1);
  await tick();
  assert.equal(s.socks.length, 3);
  // a good answer starts the waits over
  s.socks[2]!.onopen?.();
  s.socks[2]!.onmessage?.({ data: '{"t":"screen"}' });
  s.socks[2]!.onclose?.();
  s.clk.advance(500);
  await tick();
  assert.equal(s.socks.length, 4);
});
