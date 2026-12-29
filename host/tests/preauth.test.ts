// Gateway preAuth (lead review of 471): signed-out callers are told apart by source address, so one script cannot use up the sign-in bucket for everyone, and they are never a person.
import test from "node:test";
import assert from "node:assert/strict";
import { preAuthSession, sourceOf } from "../src/daemon/preauth.ts";

const idOf = (h: Record<string, string>, caller: "anonymous" | "pending" = "anonymous") =>
  preAuthSession("spc_x", caller, h).principal.id;

test("two different addresses get separate ids, the same address the same id, and the id says which kind of caller", () => {
  const a = idOf({ "x-vyre-remote": "203.0.113.9" }),
    b = idOf({ "x-vyre-remote": "198.51.100.4" });
  assert.notEqual(a, b);
  assert.equal(a, idOf({ "x-vyre-remote": "203.0.113.9" }));
  assert.match(a, /^act_anon_[0-9a-f]{16}$/);
  assert.match(idOf({ "x-vyre-remote": "203.0.113.9" }, "pending"), /^act_pending_[0-9a-f]{16}$/);
  assert.notEqual(
    a,
    idOf({ "x-vyre-remote": "203.0.113.9" }, "pending"),
    "an anonymous and a pending caller from one address are two buckets",
  );
});

test("the principal is an actor, never a person or a service, and carries no address", () => {
  const s = preAuthSession("spc_x", "anonymous", { "x-vyre-remote": "203.0.113.9" });
  assert.equal(s.principal.kind, "actor");
  assert.ok(!JSON.stringify(s).includes("203.0.113.9"));
});

test("a client cannot pick its own bucket: x-forwarded-for counts only behind a proxy on this machine", () => {
  assert.equal(
    sourceOf({ "x-vyre-remote": "203.0.113.9", "x-forwarded-for": "198.51.100.4" }),
    "203.0.113.9",
    "a remote socket's forwarded header is ignored",
  );
  assert.equal(
    sourceOf({ "x-vyre-remote": "127.0.0.1", "x-forwarded-for": "198.51.100.4, 10.0.0.1" }),
    "10.0.0.1",
    "behind the local proxy the last entry is the one the proxy added; a client-set first entry cannot pick the bucket",
  );
  assert.equal(sourceOf({ "x-vyre-remote": "::1", "x-forwarded-for": "198.51.100.4" }), "198.51.100.4");
  assert.equal(sourceOf({ "x-vyre-remote": "127.0.0.1" }), "127.0.0.1");
  assert.equal(sourceOf({}), "unknown");
  assert.equal(
    idOf({ "x-vyre-remote": "203.0.113.9", "x-forwarded-for": "1.1.1.1" }),
    idOf({ "x-vyre-remote": "203.0.113.9" }),
  );
});

test("a caller is counted by their network: one IPv6 home is one caller, however many addresses it uses", () => {
  const at = (ip: string) => idOf({ "x-vyre-remote": ip });
  assert.equal(at("2001:db8:1:2::1"), at("2001:db8:1:2:ffff::9"));
  assert.notEqual(at("2001:db8:1:2::1"), at("2001:db8:1:3::1"));
  assert.notEqual(at("203.0.113.9"), at("203.0.113.10"), "an IPv4 address stays its own");
});

test("a caller through the relay is never this computer, also when the relay does not say where they are", () => {
  const here = idOf({ "x-vyre-remote": "127.0.0.1" });
  const relayed = { "x-vyre-remote": "127.0.0.1", "x-vyre-via": "relay" };
  assert.notEqual(idOf(relayed), here);
  assert.equal(idOf({ ...relayed, "x-forwarded-for": "203.0.113.9" }), idOf({ "x-vyre-remote": "203.0.113.9" }));
  assert.equal(idOf({ "x-vyre-remote": "::1" }), here, "both spellings of this computer are one");
});
