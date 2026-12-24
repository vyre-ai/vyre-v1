// The TV's open address: how often one stranger may ask, on a clock moved by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { createTvRoute } from "../src/routes/tv.ts";

let at = 0;
const route = createTvRoute({
  host: async () => ({ code: "ABCD", secret: "0".repeat(64) }),
  slides: async () => ({ slides: [], today: "2026-12-22" }),
  now: () => at,
});
const start = async (from: string): Promise<number> => {
  let status = 0;
  const req = { url: "/tv/start", method: "POST", headers: {}, socket: { remoteAddress: from } } as unknown as http.IncomingMessage;
  const res = { setHeader: () => {}, writeHead: (s: number) => void (status = s), end: () => {} } as unknown as http.ServerResponse;
  assert.equal(route.handle(req, res), true);
  await new Promise((done) => setImmediate(done));
  return status;
};

test("one address can not fill the thirty places for waiting TVs within the five minutes a code lives", async () => {
  let codes = 0;
  for (at = 0; at < 300_000; at += 5_000) if ((await start("198.51.100.1")) === 200) codes++;
  assert.ok(codes <= 10, `${codes} codes for one address`);
  assert.equal(await start("198.51.100.2"), 200, "somebody else is not held back by that stranger");
  at = 301_000;
  assert.equal(await start("198.51.100.1"), 200, "and it may ask again later");
});

const REAL = "1".repeat(64);
const asked: Record<string, unknown>[] = [];
const strict = createTvRoute({
  host: async (cap, input) => {
    asked.push(input);
    if (cap === "tv.code") return { code: "ABCD", secret: "2".repeat(64) };
    return { state: input["secret"] === REAL ? "waiting" : "off" };
  },
  slides: async () => ({ slides: [], today: "2026-12-22" }),
  now: () => 0,
});
const send = async (method: string, url: string, from: string, key?: string): Promise<number> => {
  let status = 0;
  const req = { url, method, headers: key ? { "x-tv-key": key } : {}, socket: { remoteAddress: from } } as unknown as http.IncomingMessage;
  const res = { setHeader: () => {}, writeHead: (s: number) => void (status = s), end: () => {} } as unknown as http.ServerResponse;
  strict.handle(req, res);
  await new Promise((done) => setImmediate(done));
  return status;
};

test("a TV with a real key is not held back by others on its connection, so it hears that it was stopped", async () => {
  const office = "198.51.100.7";
  assert.equal(await send("GET", "/tv/slides", office, REAL), 200);
  let last = 200;
  for (let i = 0; i < 200; i++) last = await send("GET", "/tv/slides", office, "f".repeat(64));
  assert.equal(last, 429, "made-up keys are still limited");
  assert.equal(await send("GET", "/tv/slides", office, REAL), 200);
  // and a TV that was just given its key, on the same crowded connection
  assert.equal(await send("GET", "/tv/slides", office, "2".repeat(64)), 429);
  assert.equal(await send("POST", "/tv/start", office), 200);
  assert.equal(await send("GET", "/tv/slides", office, "2".repeat(64)), 200);
});

test("one house on a modern connection counts as one address", async () => {
  let codes = 0;
  for (let i = 1; i <= 40; i++) if ((await send("POST", "/tv/start", `2001:db8:1:1::${i.toString(16)}`)) === 200) codes++;
  assert.ok(codes <= 10, `${codes} codes for one house`);
  assert.equal(await send("POST", "/tv/start", "2001:db8:1:2::1"), 200, "the next house is not held back");
  const froms = new Set(asked.slice(-11).map((i) => i["from"]));
  assert.equal(froms.size, 2, "the host is told which house asked, not the address itself");
  assert.doesNotMatch(JSON.stringify([...froms]), /2001|db8/);
});

test("after a restart, a TV on a crowded line is still heard: its key is looked up before it is counted with its neighbours", async () => {
  const office = "198.51.100.8";
  const fresh = createTvRoute({
    host: async (_cap, input) => ({ state: input["secret"] === REAL ? "waiting" : "off" }),
    slides: async () => ({ slides: [], today: "2026-12-22" }),
    now: () => 0,
  });
  const get = async (key: string): Promise<number> => {
    let status = 0;
    const req = { url: "/tv/slides", method: "GET", headers: { "x-tv-key": key }, socket: { remoteAddress: office } } as unknown as http.IncomingMessage;
    const res = { setHeader: () => {}, writeHead: (s: number) => void (status = s), end: () => {} } as unknown as http.ServerResponse;
    fresh.handle(req, res);
    await new Promise((done) => setImmediate(done));
    return status;
  };
  let last = 200;
  for (let i = 0; i < 80; i++) last = await get("f".repeat(64));
  assert.equal(last, 429);
  assert.equal(await get(REAL), 200);
});

test("the host is told the wider range a house is in, so one customer with many blocks counts as one", async () => {
  asked.length = 0;
  for (const from of ["2001:db8:2:1::1", "2001:db8:2:2::1", "2001:db8:3:1::1"]) await send("POST", "/tv/start", from);
  const [a, b, c] = asked.map((i) => String(i["from"]));
  assert.equal(a!.slice(0, 32), b!.slice(0, 32), "one range");
  assert.notEqual(a!.slice(32), b!.slice(32), "two houses");
  assert.notEqual(a!.slice(0, 32), c!.slice(0, 32), "another range");
});

test("every file the TV page imports is one it serves, or the screen stays blank", () => {
  const served = (url: string): { status: number; body: string } => {
    const out = { status: 0, body: "" };
    const req = { url, method: "GET", headers: {}, socket: { remoteAddress: "192.0.2.9" } } as unknown as http.IncomingMessage;
    const res = { setHeader: () => {}, writeHead: (s: number) => void (out.status = s), end: (b?: unknown) => void (out.body = String(b ?? "")) } as unknown as http.ServerResponse;
    strict.handle(req, res);
    return out;
  };
  const queue = ["/tv/src/host/src/routes/tv-page/wall.ts"];
  const seen = new Set<string>();
  while (queue.length) {
    const url = queue.pop()!;
    if (seen.has(url)) continue;
    seen.add(url);
    const got = served(url);
    assert.equal(got.status, 200, url);
    for (const m of got.body.matchAll(/(?:from|import)\s*"(\.[^"]+)"/g)) queue.push(new URL(m[1]!, `http://tv${url}`).pathname);
  }
  assert.ok(seen.size > 5, "the imports were followed");
});
