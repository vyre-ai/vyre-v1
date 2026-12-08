// The app's live sockets through the relay, end to end minus a browser (#935): a host claims a name through the real relay Worker (fake Workers runtime), a loopback server stands where the
// host's gateway stands and answers a WebSocket on each stream path of relay/client/streams.js (the sync socket, Glass, a terminal's screen, an agent's browser), and the service worker's own
// page bridge (shell/live.js) opens each one over the sealed channel the way the page's shim asks it to, sends a message and reads the echo. A path that is not on the list is refused.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { acceptPeer } from "../host/src/ws.ts";
import worker, * as W from "../relay/worker/index.js";
import { createRuntime } from "../relay/worker/fake-cf.js";
import { connect } from "../relay/client/client.js";
import { memoryKeyStore, webCrypto } from "../relay/client/webcrypto.js";
import { createLive } from "../relay/client/shell/live.js";
import { STREAMS } from "../relay/client/streams.js";
import { openDb } from "../host/src/daemon/sqlite.ts";
import { HOST_TABLES } from "../host/src/daemon/hosttables.ts";
import { pollCommands, defaultNetworkPort } from "../host/src/daemon/commands.ts";
import { createPhonePort } from "../host/src/daemon/phone.ts";
import { startRelayBox } from "../host/src/seams/relay.ts";
import { attestedBoxKey } from "../relay/client/attest.js";

/** One real path for each stream, as the app builds it. */
const PATHS = {
  sync: "/sync/v1/ws?token=t",
  glass: "/v1/streams/computers/glass?ticket=t",
  terminal: "/terminals/trm_01a22caf89814750bbb4b7736a514b23/ws",
  browser:
    "/browsers/agt_01a22cae4fc5456d9ea77cd63eb35322/ws?ticket=cpt_0dc46d0fd821d24d2e1fd891b7bb4874feef7476438bc63b",
};

test("every live stream of the app opens through the relay and carries messages both ways; a path not on the list does not", async (t) => {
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
  const seen = [];
  const server = http.createServer((_q, res) => res.end("{}"));
  server.on("upgrade", (req, sock, head) => {
    seen.push(req.url);
    if (!Object.values(PATHS).includes(req.url)) {
      sock.destroy();
      return;
    }
    const peer = acceptPeer(req, sock, head, 1 << 16);
    peer?.onMessage((m, bin) => peer.send(bin ? m : m.toString()));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-streams-"));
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
  const deps = { db, supervisor: { has: () => false }, network: defaultNetworkPort(), phone, now: () => Date.now() };
  t.after(async () => {
    box?.stop();
    server.close();
    db.close?.();
    await rt.settle();
  });
  db.run(
    "INSERT OR REPLACE INTO network_phone (id, name, nickname, state, detail, box_key, reported_at) VALUES (1, 'alex', 'Home', 'claiming', NULL, NULL, ?)",
    Date.now(),
  );
  db.run(
    "INSERT INTO network_command (kind, target, by_principal, at, done_at) VALUES ('phone_claim', ?, 'usr_x', ?, NULL)",
    JSON.stringify({ name: "alex", nickname: "Home" }),
    Date.now(),
  );
  await pollCommands(deps);
  await rt.settle();
  const info = await (await rt.fetch("https://alex.vyre.run/__vyre/info.json")).json();
  const conn = connect({
    relay: info.relay,
    route: info.route,
    box: await attestedBoxKey(info),
    WebSocket: rt.WebSocket,
    crypto: webCrypto(),
    keyStore: memoryKeyStore(),
    about: { kind: "web" },
    visibility: { hidden: () => false, on: () => () => {} },
  });
  t.after(() => conn.close());
  const live = createLive({ conn: () => conn });
  const events = [];
  const page = { id: "page1", postMessage: (m) => events.push(m.vyreWs) };
  const wait = async (f) => {
    for (let i = 0; i < 400; i++) {
      const r = f();
      if (r) return r;
      await new Promise((r2) => setTimeout(r2, 25));
    }
    return undefined;
  };
  assert.deepEqual(Object.keys(PATHS).sort(), STREAMS.map((s) => s.name).sort(), "a new stream needs a path here");
  let id = 0;
  for (const [name, p] of Object.entries(PATHS)) {
    const mine = ++id;
    live.message(page, { vyreWs: { t: "open", id: mine, url: `https://alex.vyre.run${p}` } });
    const opened = await wait(() => events.find((e) => e.id === mine && e.t === "open"));
    assert.ok(
      opened,
      `${name}: the socket opened through the relay (${JSON.stringify(events.filter((e) => e.id === mine))})`,
    );
    live.message(page, { vyreWs: { t: "send", id: mine, text: `hello ${name}` } });
    const got = await wait(() => events.find((e) => e.id === mine && e.t === "message"));
    assert.ok(got, `${name}: the box's answer came back`);
    assert.match(JSON.stringify(got), new RegExp(`hello ${name}`));
  }
  const bad = ++id;
  live.message(page, { vyreWs: { t: "open", id: bad, url: "https://alex.vyre.run/terminals/../etc/ws" } });
  const closed = await wait(() => events.find((e) => e.id === bad && e.t === "close"));
  assert.ok(closed, "a path not on the list is closed for the page");
  assert.ok(!seen.some((u) => u.includes("etc")), "and never reaches the box");
});
