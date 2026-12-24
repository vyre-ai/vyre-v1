// A person's computer links to a Team Space on Vyre's relay (side finding of #935): the device link dials the Space's address with a plain WebSocket and the engine it starts calls it with plain HTTP, and a
// relay name such as larkin.vyre.run answers both with its shell page. The Space is a stand-in behind the real relay Worker (fake Workers runtime); the daemon's relay-space proxy (host/src/peers/relay-space.ts)
// gives the link a loopback address that carries each request and each WebSocket over the sealed channel, with the key the box signed in the name's info.json.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import worker, * as W from "../relay/worker/index.js";
import { createRuntime } from "../relay/worker/fake-cf.js";
import { openDb } from "../host/src/daemon/sqlite.ts";
import { HOST_TABLES } from "../host/src/daemon/hosttables.ts";
import { pollCommands, defaultNetworkPort } from "../host/src/daemon/commands.ts";
import { createPhonePort } from "../host/src/daemon/phone.ts";
import { startRelayBox } from "../host/src/seams/relay.ts";
import { acceptPeer } from "../host/src/ws.ts";
import { platformSocket } from "../host/src/compute/node.ts";
import { runDeviceLink } from "../host/src/compute/device-link.ts";
import { relaySpaceOf, serveRelaySpace } from "../host/src/peers/relay-space.ts";

test("the device link and an engine's request reach a Space on a relay name through the daemon's loopback proxy; a plain socket to the name does not", async (t) => {
  const rt = createRuntime({
    worker,
    Class: W.RouteRelay,
    classes: { TICKETS: W.PairTicket, CODES: W.CodeSlot, SIGNIN: W.SigninSlot, HOSTS: W.HostSlot },
    env: {
      DOH_FETCH: async () => new Response(JSON.stringify({ Status: 0 })),
      ORIGIN_FETCH: async () => new Response("origin", { status: 200 }),
      NAMES_FETCH: async () => new Response(JSON.stringify({ data: { status: "ok" } })),
      RELAY_PUBLIC_URL: "ws://relay.test",
    },
  });
  // the Space: /compute/stream is a WebSocket that wants the person's token and says hello back; /v1/ping answers a request, in two pieces
  const heard = [];
  const server = http.createServer((req, res) => {
    heard.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    res.writeHead(200, { "content-type": "text/plain" });
    res.write("pong ");
    setTimeout(() => res.end("again"), 20);
  });
  server.on("upgrade", (req, sock, head) => {
    if (req.url !== "/compute/stream" || req.headers.authorization !== "Bearer tok-ada") return sock.destroy();
    const peer = acceptPeer(req, sock, head, 1 << 16);
    peer?.onMessage((m) => {
      heard.push(`ws ${m.toString()}`);
      peer.send(JSON.stringify({ t: "ready" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-devlink-"));
  const db = openDb(path.join(dir, "modules.db"));
  db.exec(HOST_TABLES);
  let box = null;
  const phone = createPhonePort({
    current: () => box,
    start: () =>
      (box ??= startRelayBox({
        relayUrl: "ws://relay.test",
        dataDir: dir,
        localPort: () => server.address().port,
        onState: () => {},
        WebSocket: rt.WebSocket,
      })),
    dropped: () => {
      box = null;
    },
    configured: false,
  });
  let proxy = null;
  t.after(async () => {
    proxy?.stop();
    box?.stop();
    server.close();
    db.close?.();
    await rt.settle();
  });
  db.run(
    "INSERT OR REPLACE INTO network_phone (id, name, nickname, state, detail, box_key, reported_at) VALUES (1, 'northwind', 'Northwind', 'claiming', NULL, NULL, ?)",
    Date.now(),
  );
  db.run(
    "INSERT INTO network_command (kind, target, by_principal, at, done_at) VALUES ('phone_claim', ?, 'usr_x', ?, NULL)",
    JSON.stringify({ name: "northwind", nickname: "Northwind" }),
    Date.now(),
  );
  await pollCommands({
    db,
    supervisor: { has: () => false },
    network: defaultNetworkPort(),
    phone,
    now: () => Date.now(),
  });
  await rt.settle();

  // the gap: a plain WebSocket to the name's own address never opens (the name answers its shell page, not a socket)
  const plain = new rt.WebSocket("wss://northwind.vyre.run/compute/stream");
  const plainOpened = await new Promise((resolve) => {
    plain.onopen = () => resolve(true);
    plain.onclose = () => resolve(false);
    plain.onerror = () => resolve(false);
    setTimeout(() => resolve(false), 1500);
  });
  assert.equal(plainOpened, false, "a plain socket to a relay name is not the Space's socket");
  assert.deepEqual(
    heard.filter((h) => h.startsWith("ws ")),
    [],
  );

  // the fix: the address is read from the name's info.json (the key the box signed), and a loopback proxy carries what the link sends
  const target = await relaySpaceOf("https://northwind.vyre.run", {
    fetch: (u, init) => rt.fetch(String(u), init),
  });
  assert.ok(target && target.box.length === 32, "the name's attested box key is found");
  assert.equal(await relaySpaceOf("http://127.0.0.1:1"), null, "a loopback address is not a relay name");
  proxy = await serveRelaySpace(target, { WebSocket: rt.WebSocket, host: "127.0.0.1" });
  assert.match(proxy.origin, /^http:\/\/127\.0\.0\.1:\d+$/);

  // an engine's plain request to the Space's address, streamed back in order
  const got = await fetch(`${proxy.origin}/v1/ping`, { headers: { authorization: "Bearer tok-ada" } });
  assert.equal(got.status, 200);
  assert.equal(await got.text(), "pong again");
  assert.ok(heard.includes("GET /v1/ping Bearer tok-ada"), `the Space saw the request: ${heard.join(" | ")}`);

  // the device link: the socket opens through the proxy with the person's token, and the Space's answer reaches the link
  const ac = new AbortController();
  const lines = [];
  const link = runDeviceLink({
    server: proxy.origin,
    token: "tok-ada",
    dataDir: dir,
    name: "Ada's laptop",
    engines: [],
    launcher: { spawn: async () => Promise.reject(new Error("no engines here")) },
    socket: platformSocket,
    sleep: (ms, sig) =>
      new Promise((resolve, reject) => {
        const x = setTimeout(resolve, Math.min(ms, 50));
        sig.addEventListener("abort", () => (clearTimeout(x), reject(new Error("stopped"))), { once: true });
      }),
    signal: ac.signal,
    log: (l) => lines.push(l),
  });
  for (let i = 0; i < 100 && !heard.some((h) => h.startsWith("ws ")); i++) await new Promise((r) => setTimeout(r, 50));
  ac.abort();
  assert.equal(await link, "stopped");
  const hello = heard.find((h) => h.startsWith("ws "));
  assert.ok(
    hello,
    `the device link said hello to the Space through the relay: ${heard.join(" | ")} ${lines.join(" | ")}`,
  );
  assert.match(hello, /Ada's laptop/);
});
