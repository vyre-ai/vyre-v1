// A visitor on a relay name writes the request head itself (their browser seals it for the box), so nothing in it can name who is calling or say the link is https. The relay seam removes every forwarded
// header and every header this server vouches with before the request goes to the daemon's own gateway, in all three callers (stream, public request, hook), and adds only what it knows.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { servePublic, serveStream } from "../src/seams/relay.ts";
import type { Channel, Stream } from "../src/seams/relay.ts";
import { NO_TRUST, clientOf, parseTrust, setTrust } from "../src/daemon/proxy-trust.ts";

const FORGED = {
  "x-forwarded-for": "198.51.100.77",
  "x-forwarded-proto": "https",
  "x-forwarded-host": "evil.example",
  "x-forwarded-port": "443",
  "x-real-ip": "198.51.100.78",
  forwarded: "for=198.51.100.79;proto=https",
  "cf-connecting-ip": "198.51.100.80",
  "cf-visitor": '{"scheme":"https"}',
  "true-client-ip": "198.51.100.81",
  "x-client-ip": "198.51.100.82",
  "x-vyre-remote": "198.51.100.83",
  "x-vyre-visitor": "198.51.100.84",
  "x-vyre-visitor-mac": "A".repeat(43),
  "x-vyre-via": "device",
  "x-vyre-box": "forged",
};

async function gateway(): Promise<{
  port: number;
  seen: () => { headers: http.IncomingHttpHeaders; who: { address: string; secure: boolean } };
  close: () => void;
}> {
  let last: { headers: http.IncomingHttpHeaders; who: { address: string; secure: boolean } } | null = null;
  const server = http.createServer((req, res) => {
    const c = clientOf(req);
    last = { headers: { ...req.headers }, who: { address: c.address, secure: c.secure } };
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    seen: () => last!,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const FORWARDERS = [
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-real-ip",
  "forwarded",
  "cf-connecting-ip",
  "cf-visitor",
  "true-client-ip",
  "x-client-ip",
  "x-vyre-remote",
  "x-vyre-box",
];

test("a stream's head cannot choose the caller address or https: the gateway sees the loopback hop, whatever trust says", async () => {
  setTrust(parseTrust("cf"));
  const g = await gateway();
  try {
    const s: Stream = {
      id: 1,
      head: {
        method: "POST",
        path: "/v1/identity/sign_in",
        headers: {
          ...FORGED,
          "x-vyre-trace": "0123456789abcdef0123456789abcdef-0123456789abcdef",
          "x-vyre-setup-key": "k",
        },
      },
      body: [],
      bodyBytes: 0,
      ended: true,
    };
    const ch = {
      streams: new Map([[1, s]]),
      respond: () => undefined,
      write: () => undefined,
      end: () => undefined,
      reset: () => undefined,
    } as unknown as Channel;
    serveStream(s, ch, g.port);
    for (
      let i = 0;
      i < 100 &&
      !(() => {
        try {
          return g.seen();
        } catch {
          return null;
        }
      })();
      i++
    )
      await new Promise((r) => setTimeout(r, 20));
    const seen = g.seen();
    for (const h of FORWARDERS) assert.equal(seen.headers[h], undefined, `${h} reached the gateway`);
    assert.equal(seen.headers["x-vyre-setup-key"], "k", "the app's own headers still cross");
    assert.ok(seen.headers["x-vyre-trace"]);
    assert.equal(seen.headers["x-vyre-via"], "relay", "the seam's own marker, not the visitor's");
    assert.equal(seen.who.address, "127.0.0.1", "the caller address is the loopback hop, not the visitor's word");
    assert.equal(
      seen.who.secure,
      true,
      "the relay hop itself is the loopback link (secure by the loopback rule), not by a header",
    );
  } finally {
    setTrust(NO_TRUST);
    g.close();
  }
});

test("a public request and a hook strip the same, and carry only what the relay itself knows", async () => {
  setTrust(parseTrust("cf"));
  const g = await gateway();
  try {
    const out: unknown[] = [];
    servePublic(
      (m) => out.push(m),
      { id: "p1", method: "GET", path: "/p/x", ip: "203.0.113.5", headers: FORGED },
      new Uint8Array(),
      g.port,
    );
    for (
      let i = 0;
      i < 100 &&
      !(() => {
        try {
          return g.seen();
        } catch {
          return null;
        }
      })();
      i++
    )
      await new Promise((r) => setTimeout(r, 20));
    const seen = g.seen();
    for (const h of FORWARDERS) assert.equal(seen.headers[h], undefined, `public: ${h} reached the gateway`);
    assert.equal(seen.headers["x-vyre-visitor"], "203.0.113.5", "the relay's own visitor value, with its own MAC");
    assert.notEqual(seen.headers["x-vyre-visitor-mac"], "A".repeat(43));
  } finally {
    setTrust(NO_TRUST);
    g.close();
  }
});

test("a hook request carries only the relay's own address entry, whatever headers the visitor wrote", async () => {
  const g = await gateway();
  try {
    servePublic(
      () => undefined,
      {
        id: "h1",
        method: "POST",
        path: "/hooks/automation/aut_abc123/secretsecret12",
        ip: "203.0.113.9",
        headers: { ...FORGED, "content-type": "application/json" },
      },
      new Uint8Array(Buffer.from("{}")),
      g.port,
    );
    for (
      let i = 0;
      i < 100 &&
      !(() => {
        try {
          return g.seen();
        } catch {
          return null;
        }
      })();
      i++
    )
      await new Promise((r) => setTimeout(r, 20));
    const seen = g.seen();
    assert.equal(seen.headers["x-forwarded-for"], "203.0.113.9");
    for (const h of FORWARDERS.filter((x) => x !== "x-forwarded-for"))
      assert.equal(seen.headers[h], undefined, `hook: ${h}`);
    assert.equal(seen.headers["x-vyre-visitor"], undefined);
  } finally {
    g.close();
  }
});

test("every header proxy-trust.ts reads to decide the caller is removed by the seam, so a header added there cannot be forgotten here", async () => {
  const { FORWARD_HEADERS } = await import("../src/daemon/proxy-trust.ts");
  const g = await gateway();
  try {
    const headers = Object.fromEntries(FORWARD_HEADERS.map((h) => [h, "198.51.100.1"]));
    const s: Stream = {
      id: 1,
      head: { method: "GET", path: "/healthz-x", headers },
      body: [],
      bodyBytes: 0,
      ended: true,
    };
    const ch = {
      streams: new Map([[1, s]]),
      respond: () => undefined,
      write: () => undefined,
      end: () => undefined,
      reset: () => undefined,
    } as unknown as Channel;
    serveStream(s, ch, g.port);
    for (
      let i = 0;
      i < 100 &&
      !(() => {
        try {
          return g.seen();
        } catch {
          return null;
        }
      })();
      i++
    )
      await new Promise((r) => setTimeout(r, 20));
    for (const h of FORWARD_HEADERS) assert.equal(g.seen().headers[h], undefined, h);
  } finally {
    g.close();
  }
});

test("a stream carries the address the relay saw, in place of the one the device wrote", async () => {
  const g = await gateway();
  try {
    const answered = Promise.withResolvers<void>();
    const s: Stream = {
      id: 1,
      head: { method: "POST", path: "/v1/identity/sign_in", headers: FORGED },
      body: [],
      bodyBytes: 0,
      ended: true,
    };
    const ch = {
      streams: new Map([[1, s]]),
      respond: () => answered.resolve(),
      write: () => undefined,
      end: () => undefined,
      reset: () => answered.resolve(),
    } as unknown as Channel;
    serveStream(s, ch, g.port, null, "203.0.113.9");
    await answered.promise;
    assert.equal(g.seen().headers["x-forwarded-for"], "203.0.113.9");
    assert.equal(g.seen().who.address, "203.0.113.9");
    assert.equal(g.seen().headers["x-vyre-via"], "relay");
  } finally {
    g.close();
  }
});
