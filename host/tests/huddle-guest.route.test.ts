// The guest route with a fake module: the same shell for every link, one refusal for every bad link, the page's files, the guest's one stream, and nothing internal on the wire.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createGuestRoute, GUEST_REFUSAL } from "../src/routes/huddle-guest.ts";
import { createGuestStreams, createHuddlesHost } from "../src/seams/huddles.ts";

const GOOD = "A".repeat(43);
const BAD = "B".repeat(43);

async function up(over: { call?: (cap: string, input: Record<string, unknown>) => Promise<unknown>; recheckMs?: number } = {}) {
  const valid = { ok: true };
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const streams = createGuestStreams();
  const route = createGuestRoute({
    streams,
    heartbeatMs: 50,
    ...(over.recheckMs ? { recheckMs: over.recheckMs } : {}),
    call:
      over.call ??
      (async (cap, input) => {
        calls.push({ cap, input });
        if (input["token"] !== GOOD || !valid.ok) throw { error: { code: "auth.bad_credentials", message: "internal words" } };
        if (cap === "huddles.guest_view") return { me: { who: "guest:abc", state: "invited" }, huddle: { parties: [] }, names: {} };
        if (input["op"] === "join" && input["name"] === "FULL") throw { error: { code: "validation.precondition_failed", message: "Huddles hold up to 4 people for now." } };
        return { result: { ok: true, op: input["op"] } };
      }),
  });
  const server = http.createServer((req, res) => {
    const m = /^\/p\/huddle\/([^/]*)(\/.*)?$/.exec(req.url ?? "");
    if (!m) return void res.writeHead(404).end();
    route.handle(req, res, m[1]!, m[2] ?? "");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, calls, streams, valid, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
}
const post = (u: string, body: unknown) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the page is the same bytes for every link, and opening it asks the module nothing", async () => {
  const s = await up();
  try {
    const a = await (await fetch(`${s.base}/p/huddle/${GOOD}/`)).text();
    const b = await (await fetch(`${s.base}/p/huddle/${BAD}/`)).text();
    assert.equal(a, b);
    assert.match(a, /Join the huddle/);
    assert.equal(s.calls.length, 0, "a scanner opening the link joins nobody and reads nothing");
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/`);
    assert.match(String(r.headers.get("content-security-policy")), /script-src 'self'/);
    assert.equal(r.headers.get("x-frame-options"), "DENY");
  } finally {
    await s.close();
  }
});

test("the page's files: the guest's script and the app's own mesh and player, as plain JavaScript", async () => {
  const s = await up();
  try {
    for (const [name, needle] of [["guest.js", "createMesh"], ["mesh.js", "export function createMesh"], ["player.js", "export function createVoicePlayer"]] as const) {
      const r = await fetch(`${s.base}/p/huddle/${GOOD}/assets/${name}`);
      assert.equal(r.status, 200, name);
      assert.match(String(r.headers.get("content-type")), /javascript/);
      const text = await r.text();
      assert.ok(text.includes(needle), name);
      if (name !== "guest.js") assert.ok(!/\binterface\b|: string\b/.test(text), `${name} has no types left`);
    }
    assert.equal((await fetch(`${s.base}/p/huddle/${GOOD}/assets/nothing.js`)).status, 404);
  } finally {
    await s.close();
  }
});

test("a bad link gets the one refusal, whatever is wrong with it", async () => {
  const s = await up();
  try {
    const bodies = new Set<string>();
    for (const t of [BAD, "short", "x".repeat(44)]) {
      const r = await post(`${s.base}/p/huddle/${t}/join`, { name: "Sam" });
      assert.equal(r.status, 404, t);
      bodies.add(await r.text());
    }
    assert.equal(bodies.size, 1, "byte-identical");
    assert.match([...bodies][0]!, new RegExp(GUEST_REFUSAL.slice(0, 20)));
    assert.ok(![...bodies][0]!.includes("internal words"));
    assert.equal((await fetch(`${s.base}/p/huddle/short/`)).status, 404);
  } finally {
    await s.close();
  }
});

test("the guest's acts reach the module as the link's own, and its refusals come back as plain words", async () => {
  const s = await up();
  try {
    const j = await post(`${s.base}/p/huddle/${GOOD}/join`, { name: "Sam", extra: "ignored" });
    assert.equal(j.status, 200);
    assert.deepEqual(s.calls.at(-1), { cap: "huddles.guest_act", input: { token: GOOD, op: "join", name: "Sam" } });
    await post(`${s.base}/p/huddle/${GOOD}/signal`, { to: "usr_a", kind: "offer", data: { sdp: "x" } });
    assert.deepEqual(s.calls.at(-1)!.input, { token: GOOD, op: "signal", to: "usr_a", kind: "offer", data: { sdp: "x" } });
    await post(`${s.base}/p/huddle/${GOOD}/mute`, { on: true });
    assert.deepEqual(s.calls.at(-1)!.input, { token: GOOD, op: "mute", on: true });
    const full = await post(`${s.base}/p/huddle/${GOOD}/join`, { name: "FULL" });
    assert.equal(full.status, 409);
    assert.equal(((await full.json()) as { error: { message: string } }).error.message, "Huddles hold up to 4 people for now.");
    assert.equal((await post(`${s.base}/p/huddle/${GOOD}/delete`, {})).status, 404, "no other act exists");
    const wrong = await fetch(`${s.base}/p/huddle/${GOOD}/join`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
    assert.equal(wrong.status, 415);
  } finally {
    await s.close();
  }
});

test("the stream: frames for this guest and nobody else, the room's heartbeat, and it closes with the page", async () => {
  const s = await up();
  try {
    const ac = new AbortController();
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/stream`, { signal: ac.signal });
    assert.equal(r.status, 200);
    assert.match(String(r.headers.get("content-type")), /text\/event-stream/);
    const reader = r.body!.getReader();
    const text = async (until: RegExp): Promise<string> => {
      let got = "";
      const dec = new TextDecoder();
      for (let i = 0; i < 50 && !until.test(got); i++) got += dec.decode((await reader.read()).value ?? new Uint8Array());
      return got;
    };
    await text(/retry/);
    const host = createHuddlesHost({ live: () => null, guests: s.streams, mayOpen: async () => false, agents: async () => [], postAs: async () => {} });
    assert.equal(host.publish({ trace: { traceId: "t" }, space: "spc" } as never, ["guest:abc", "guest:other", "usr_x"], { t: "hsig", from: "usr_x" }), 1, "one open stream was reached");
    const got = await text(/hsig/);
    assert.match(got, /data: \{"t":"hsig","from":"usr_x"\}/);
    assert.equal(s.streams.size(), 1);
    ac.abort();
    for (let i = 0; i < 50 && s.streams.size() > 0; i++) await new Promise((x) => setTimeout(x, 20));
    assert.equal(s.streams.size(), 0, "gone with the page");
    assert.equal((await fetch(`${s.base}/p/huddle/${BAD}/stream`)).status, 404);
  } finally {
    await s.close();
  }
});

test("a second stream for the same guest replaces the first", async () => {
  const streams = createGuestStreams();
  let closed = 0;
  streams.attach("guest:a", () => undefined, () => closed++);
  streams.attach("guest:a", () => undefined, () => closed++);
  assert.deepEqual([streams.size(), closed], [1, 1]);
});

test("the page's policy: its own scripts only, requests to this link only, no frames, forms or plugins, and no other page keeps a handle on it", async () => {
  const s = await up();
  try {
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/`);
    const csp = String(r.headers.get("content-security-policy"));
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.ok(!/unsafe-inline|unsafe-eval/.test(csp), "no inline or eval");
    assert.ok(csp.includes(`connect-src ${s.base}/p/huddle/${GOOD}/;`), csp);
    for (const d of ["form-action 'none'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "default-src 'none'"]) assert.ok(csp.includes(d), d);
    assert.equal(r.headers.get("cross-origin-opener-policy"), "same-origin");
    assert.equal(r.headers.get("access-control-allow-origin"), null);
    assert.ok(!/<script(?![^>]*src=)/.test(await r.text()), "no inline script");
    const odd = await fetch(`${s.base}/p/huddle/${GOOD}/`, { headers: { "x-forwarded-proto": "javascript" } });
    assert.ok(String(odd.headers.get("content-security-policy")).includes("connect-src 'self'"));
  } finally {
    await s.close();
  }
});

test("the page sends no credentials: every request it makes omits them", async () => {
  const { readFileSync } = await import("node:fs");
  const js = readFileSync(new URL("../src/routes/huddle-assets/guest.js", import.meta.url), "utf8");
  const fetches = js.match(/fetch\(/g) ?? [];
  assert.ok(fetches.length >= 3);
  let from = 0;
  for (let i = 0; i < fetches.length; i++) {
    const at = js.indexOf("fetch(", from);
    from = at + 6;
    assert.ok(js.slice(at, at + 260).includes('credentials: "omit"'), js.slice(at, at + 80));
  }
  assert.ok(!js.includes("EventSource") && !js.includes("sendBeacon") && !js.includes("document.cookie") && !js.includes("localStorage"), "nothing that carries a cookie or keeps one");
});

test("the guest routes ignore the Space's cookie: a request with a session cookie is the same request, and no cookie is set", async () => {
  const s = await up();
  try {
    const cookie = "vyre_session=SECRET-SESSION-VALUE";
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/join`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "Sam" }) });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("set-cookie"), null);
    assert.ok(!JSON.stringify(s.calls).includes("SECRET-SESSION-VALUE"), "the module is never shown it");
    const bad = await fetch(`${s.base}/p/huddle/${BAD}/join`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}" });
    assert.equal(bad.status, 404);
  } finally {
    await s.close();
  }
});

test("an open stream ends when its link stops working: the module is asked again, and the stream goes", async () => {
  const s = await up({ recheckMs: 40 });
  try {
    const ac = new AbortController();
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/stream`, { signal: ac.signal });
    const reader = r.body!.getReader();
    await reader.read();
    assert.equal(s.streams.size(), 1);
    s.valid.ok = false; // replaced, expired, or the huddle is over
    let ended = false;
    for (let i = 0; i < 100 && !ended; i++) ended = (await reader.read()).done === true;
    assert.equal(ended, true, "the response ended");
    assert.equal(s.streams.size(), 0);
    ac.abort();
  } finally {
    await s.close();
  }
});

test("dropping a guest closes its stream at once", async () => {
  const s = await up();
  try {
    const ac = new AbortController();
    const r = await fetch(`${s.base}/p/huddle/${GOOD}/stream`, { signal: ac.signal });
    const reader = r.body!.getReader();
    await reader.read();
    assert.equal(s.streams.drop("guest:abc"), true);
    let ended = false;
    for (let i = 0; i < 50 && !ended; i++) ended = (await reader.read()).done === true;
    assert.equal(ended, true);
    assert.equal(s.streams.drop("guest:abc"), false);
    ac.abort();
  } finally {
    await s.close();
  }
});
