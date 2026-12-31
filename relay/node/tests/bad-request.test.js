// One request nobody can read must not stop the relay: everybody reaches their server through it (ticket 705).
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createRelay } from "../server.js";

/** Sends these bytes as they are, the way a scanner does, and returns the first line of the answer. */
const raw = (port, text) =>
  new Promise((resolve, reject) => {
    const s = net.connect(port, "127.0.0.1", () => s.write(text));
    let got = "";
    s.on("data", (d) => (got += d));
    s.on("error", reject);
    s.on("close", () => resolve(got.split("\r\n")[0]));
  });
const head = (line, more = "") => `${line} HTTP/1.1\r\nhost: relay\r\n${more}connection: close\r\n\r\n`;

test("an address that is no address gets 400 and the relay goes on", async (t) => {
  const relay = createRelay();
  const base = (await relay.listen(0)).replace(/^ws/, "http");
  t.after(() => relay.close());
  const port = Number(new URL(base).port);
  for (const line of ["GET //", "POST //[", "GET http://["]) assert.match(await raw(port, head(line)), / 400 /, line);
  const up = "upgrade: websocket\r\nsec-websocket-key: aaaaaaaaaaaaaaaaaaaaaA==\r\n";
  assert.match(await raw(port, `GET // HTTP/1.1\r\nhost: relay\r\nconnection: Upgrade\r\n${up}\r\n`), / 400 /);
  assert.match(await raw(port, head("GET /health")), / 200 /);
});

test("a body built to break when it is read as text is refused, not fatal", async (t) => {
  const relay = createRelay();
  const base = (await relay.listen(0)).replace(/^ws/, "http");
  t.after(() => relay.close());
  const poison = { toString: 1, valueOf: 1 };
  const keys = ["loc", "fp", "wtok", "port", "addr", "code", "t"];
  const body = JSON.stringify(Object.fromEntries(keys.map((k) => [k, poison])));
  for (const path of ["/v1/pair", "/v1/setup/mbx", "/v1/reach/check", "/v1/wink/code", "/v1/signin"]) {
    const res = await fetch(new URL(path, base), { method: "POST", body, signal: AbortSignal.timeout(5000) });
    assert.ok(res.status >= 400 && res.status < 500, `${path} ${res.status}`);
  }
  // the box's own socket takes a first message from anybody
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/v1/box?route=${"a".repeat(52)}`);
  await new Promise((resolve) => {
    ws.addEventListener("message", () => ws.send(JSON.stringify({ t: "auth", pub: poison, sig: poison })));
    ws.addEventListener("close", resolve);
  });
  assert.equal((await fetch(new URL("/health", base))).status, 200);
});
