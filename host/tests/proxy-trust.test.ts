// proxy-trust.ts: forwarded headers are believed only from a peer on this machine or one the admin named. Every caller of "is this https" and "who is calling" goes through it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  clientFrom,
  clientOf,
  noteForwarded,
  normalizeIp,
  parseTrust,
  resetStray,
  setTrust,
  strayForwarders,
  NO_TRUST,
} from "../src/daemon/proxy-trust.ts";
import { sourceOf } from "../src/daemon/preauth.ts";
import { linkIsSecure } from "../src/routes/compute-stream.ts";

const BRIDGE = parseTrust("172.18.0.1");
const BRIDGE_CF = parseTrust("172.18.0.1,cf");

test("a peer that is not trusted: every forwarded header is ignored, TLS here is the only secure link", () => {
  const h = { "x-forwarded-for": "1.2.3.4", "x-forwarded-proto": "https", "cf-connecting-ip": "5.6.7.8" };
  const c = clientFrom("198.51.100.9", h, false, BRIDGE_CF);
  assert.deepEqual(c, { peer: "198.51.100.9", address: "198.51.100.9", secure: false, viaProxy: false });
  assert.equal(clientFrom("198.51.100.9", h, true, BRIDGE_CF).secure, true);
});

test("a spoofed X-Forwarded-For from an untrusted peer gives the visitor no bucket of their choosing", () => {
  assert.equal(clientFrom("203.0.113.7", { "x-forwarded-for": "9.9.9.9" }, false, BRIDGE).address, "203.0.113.7");
  assert.equal(clientFrom("172.18.0.99", { "x-forwarded-for": "9.9.9.9" }, false, BRIDGE).address, "172.18.0.99");
});

test("a trusted hop is honoured: the address it saw, and https when it says so", () => {
  const c = clientFrom("172.18.0.1", { "x-forwarded-for": "203.0.113.7", "x-forwarded-proto": "https" }, false, BRIDGE);
  assert.deepEqual(c, { peer: "172.18.0.1", address: "203.0.113.7", secure: true, viaProxy: true });
});

test("a trusted hop that is not on this machine must say https; saying http or nothing is not secure", () => {
  assert.equal(clientFrom("172.18.0.1", { "x-forwarded-proto": "http" }, false, BRIDGE).secure, false);
  assert.equal(clientFrom("172.18.0.1", {}, false, BRIDGE).secure, false);
  assert.equal(clientFrom("172.18.0.1", { "x-forwarded-proto": "https, http" }, false, BRIDGE).secure, true);
});

test("loopback keeps its old rule: no header is secure (a process on this machine), http says otherwise", () => {
  assert.equal(clientFrom("127.0.0.1", {}, false, NO_TRUST).secure, true);
  assert.equal(clientFrom("::ffff:127.0.0.1", {}, false, NO_TRUST).secure, true);
  assert.equal(clientFrom("::1", { "x-forwarded-proto": "http" }, false, NO_TRUST).secure, false);
  assert.equal(clientFrom("127.0.0.1", { "x-forwarded-proto": "https" }, false, NO_TRUST).secure, true);
});

test("several hops: the right-most entry that is not a trusted hop is the caller, whatever the visitor wrote on the left", () => {
  const t = parseTrust("172.18.0.0/16,10.0.0.5");
  const xff = "6.6.6.6, 203.0.113.7, 10.0.0.5, 172.18.0.4";
  assert.equal(clientFrom("172.18.0.1", { "x-forwarded-for": xff }, false, t).address, "203.0.113.7");
  assert.equal(clientFrom("172.18.0.1", { "x-forwarded-for": "6.6.6.6, 172.18.0.4" }, false, t).address, "6.6.6.6");
  // every entry is a hop: the left-most
  assert.equal(clientFrom("172.18.0.1", { "x-forwarded-for": "10.0.0.5, 172.18.0.4" }, false, t).address, "10.0.0.5");
});

test("a hop that wrote something that is not an address is not guessed at: the peer stands", () => {
  assert.equal(
    clientFrom("172.18.0.1", { "x-forwarded-for": "1.2.3.4, unknown" }, false, BRIDGE).address,
    "172.18.0.1",
  );
});

test("CF-Connecting-IP is believed only with the cf flag, and only from a trusted hop", () => {
  const h = { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" };
  assert.equal(clientFrom("172.18.0.1", h, false, BRIDGE).address, "198.51.100.1");
  assert.equal(clientFrom("172.18.0.1", h, false, BRIDGE_CF).address, "203.0.113.7");
  assert.equal(clientFrom("203.0.113.50", h, false, BRIDGE_CF).address, "203.0.113.50");
  assert.equal(
    clientFrom("172.18.0.1", { "cf-connecting-ip": "not-an-ip", "x-forwarded-for": "198.51.100.1" }, false, BRIDGE_CF)
      .address,
    "198.51.100.1",
  );
});

test("addresses and blocks: IPv4, IPv6, mapped forms, prefix edges", () => {
  assert.equal(normalizeIp("::FFFF:10.1.2.3"), "10.1.2.3");
  assert.equal(normalizeIp("[::1]"), "::1");
  const t = parseTrust("10.0.0.0/8, fd00::/16, 192.168.1.7/32");
  const via = (peer: string): boolean =>
    clientFrom(peer, { "x-forwarded-for": "203.0.113.7" }, false, t).address === "203.0.113.7";
  assert.equal(via("10.255.255.255"), true);
  assert.equal(via("11.0.0.1"), false);
  assert.equal(via("::ffff:10.0.0.9"), true);
  assert.equal(via("fd00:3456::1"), true);
  assert.equal(via("fe80::1"), false);
  assert.equal(via("192.168.1.7"), true);
  assert.equal(via("192.168.1.8"), false);
});

test("the setting refuses to trust everyone and names the entry that is wrong", () => {
  assert.throws(() => parseTrust("0.0.0.0/0"), /would trust every address/);
  assert.throws(() => parseTrust("::/0"), /would trust every address/);
  // two halves would trust everyone as well: a network wider than /8 (IPv4) or /16 (IPv6) is refused
  assert.throws(() => parseTrust("0.0.0.0/1"), /would trust every address/);
  assert.throws(() => parseTrust("128.0.0.0/1"), /would trust every address/);
  assert.throws(() => parseTrust("10.0.0.0/7"), /would trust every address/);
  assert.throws(() => parseTrust("::/1"), /would trust every address/);
  assert.throws(() => parseTrust("2000::/15"), /would trust every address/);
  assert.doesNotThrow(() => parseTrust("10.0.0.0/8"));
  assert.doesNotThrow(() => parseTrust("fd00::/16"));
  assert.throws(() => parseTrust("172.18.0.1, banana"), /"banana"/);
  assert.throws(() => parseTrust("10.0.0.0/33"), /prefix/);
  assert.throws(() => parseTrust("10.0.0.0/8/9"), /not an address/);
  assert.equal(parseTrust("").nets.length, 0);
  assert.equal(parseTrust(undefined).spec, "");
  assert.equal(parseTrust(" 172.18.0.1 , CF ").spec, "172.18.0.1,cf");
});

test("the same answer from every caller: sourceOf (gateway), linkIsSecure (key door, node links) and clientOf", () => {
  setTrust(BRIDGE_CF);
  try {
    const headers = {
      "x-forwarded-for": "203.0.113.7",
      "x-forwarded-proto": "https",
      "cf-connecting-ip": "203.0.113.7",
    };
    const req = { socket: { remoteAddress: "172.18.0.1" }, headers };
    assert.equal(sourceOf({ ...headers, "x-vyre-remote": "172.18.0.1" }), "203.0.113.7");
    assert.equal(clientOf(req).address, "203.0.113.7");
    assert.equal(linkIsSecure(req as unknown as Parameters<typeof linkIsSecure>[0]), true);
    // the same request from a peer nobody trusts
    const stranger = { socket: { remoteAddress: "203.0.113.50" }, headers };
    assert.equal(sourceOf({ ...headers, "x-vyre-remote": "203.0.113.50" }), "203.0.113.50");
    assert.equal(clientOf(stranger).address, "203.0.113.50");
    assert.equal(linkIsSecure(stranger as unknown as Parameters<typeof linkIsSecure>[0]), false);
  } finally {
    setTrust(NO_TRUST);
  }
});

test("two callers behind one trusted hop get two sources, and the hop alone is never a caller", () => {
  const t = BRIDGE;
  const a = clientFrom("172.18.0.1", { "x-forwarded-for": "203.0.113.1" }, false, t).address;
  const b = clientFrom("172.18.0.1", { "x-forwarded-for": "203.0.113.2" }, false, t).address;
  assert.notEqual(a, b);
  assert.notEqual(a, "172.18.0.1");
});

test("the doctor's note: forwarded headers from an untrusted peer are counted by the peer, never by a client address", () => {
  resetStray();
  const req = (peer: string, headers: Record<string, string>) => ({ socket: { remoteAddress: peer }, headers });
  noteForwarded(req("172.18.0.1", { "x-forwarded-for": "203.0.113.7" }), 1000, NO_TRUST);
  noteForwarded(req("172.18.0.1", { "cf-connecting-ip": "203.0.113.8" }), 2000, NO_TRUST);
  noteForwarded(req("172.18.0.1", {}), 3000, NO_TRUST);
  noteForwarded(req("127.0.0.1", { "x-forwarded-for": "1.1.1.1" }), 4000, NO_TRUST);
  noteForwarded(req("172.18.0.1", { "x-forwarded-for": "203.0.113.7" }), 5000, BRIDGE);
  assert.deepEqual(strayForwarders(), [{ peer: "172.18.0.1", count: 2, last: 2000 }]);
  resetStray();
});
