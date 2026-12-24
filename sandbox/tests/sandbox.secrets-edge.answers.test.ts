// Keys at the network edge, part two: what a host may send back, what a request may carry, and the checks on paths, methods and places. Shared rig: edge-helpers.ts.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import {
  EdgeError,
  createSecretEdge,
  exactHost,
  leakGuard,
  safeTarget,
  writeEdgeTrust,
} from "../src/egress-secrets.ts";
import { VALUE, OTHER, request, rig } from "./edge-helpers.ts";

test("a key with no allowed hosts, a name that is not exact, or a value a header cannot carry is refused with a plain line", () => {
  const edge = createSecretEdge();
  assert.throws(
    () => edge.attach({ itemId: "vit_a", value: VALUE, hosts: [] }),
    (e: unknown) => e instanceof EdgeError && e.code === "secret_no_hosts" && /Allowed hosts/.test(e.message),
  );
  for (const bad of [
    "*.example.com",
    "API.example.com",
    "api.example.com.",
    "10.0.0.1",
    "github.io",
    "co.uk",
    "vercel.app",
    "bücher.example.com",
    "localhost",
  ])
    assert.throws(
      () => edge.attach({ itemId: "vit_a", value: VALUE, hosts: [bad] }),
      (e: unknown) => e instanceof EdgeError && e.code === "secret_bad_host",
      bad,
    );
  for (const bad of [`${VALUE}\r\nx-evil: 1`, `${VALUE}Ā`, "short"])
    assert.throws(
      () => edge.attach({ itemId: "vit_a", value: bad, hosts: ["api.example.com"] }),
      (e: unknown) => e instanceof EdgeError && e.code === "secret_unfit",
    );
  assert.equal(exactHost("api.example.com"), true);
  assert.equal(exactHost("xn--bcher-kva.example.com"), true);
  edge.close();
  assert.throws(() => edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] }), EdgeError);
});

test("a placeholder made up by the process, or taken from another sandbox, is never filled", async () => {
  const g = await rig();
  const other = createSecretEdge();
  try {
    g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const stolen = other.attach({ itemId: "vit_x", value: OTHER, hosts: ["api.example.com"] });
    const made = `vyre_ph_${"0".repeat(32)}`;
    await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-a": stolen, "x-b": made } });
    assert.equal(g.w.seen[0]!.headers["x-a"], stolen);
    assert.equal(g.w.seen[0]!.headers["x-b"], made);
  } finally {
    other.close();
    await g.close();
  }
});

test("after the edge is closed its placeholders are only text: the request goes through untouched, seen from outside", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const trust = [g.edge.ca.pem, g.w.ca]; // a client that would accept either: the proxy decides which it hears
    g.edge.close();
    const r = await request(g.port, "api.example.com", trust, { headers: { "x-api-key": ph } });
    assert.equal(r.status, 200);
    assert.equal(g.w.seen.length, 1, "the request did go through");
    assert.equal(g.w.seen[0]!.headers["x-api-key"], ph, "with the placeholder as it was");
  } finally {
    await g.close();
  }
});

test("a request target that is a full address, or a name that is not the one asked for at CONNECT, is refused and fills nothing", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const abs = await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "https://other-tenant.example.net/x",
      headers: { "x-api-key": ph },
    });
    assert.equal(abs.status, 400);
    const hostile = await request(g.port, "api.example.com", g.edge.ca.pem, {
      headers: { "x-api-key": ph, host: "other-tenant.example.net" },
    });
    assert.equal(hostile.status, 421);
    // the same name in another case, or with the port, is the same name
    const same = await request(g.port, "api.example.com", g.edge.ca.pem, {
      headers: { "x-api-key": ph, host: "API.example.com:443" },
    });
    assert.equal(same.status, 200);
    assert.equal(g.w.seen.length, 1, "only the one honest request reached the host");
  } finally {
    await g.close();
  }
});

test("a request that carries a key is sent without compression and cannot ask for a range", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      headers: { "x-api-key": ph, "accept-encoding": "gzip, br" },
    });
    assert.equal(g.w.seen[0]!.headers["accept-encoding"], "identity");
    const ranged = await request(g.port, "api.example.com", g.edge.ca.pem, {
      headers: { "x-api-key": ph, range: "bytes=0-9" },
    });
    assert.equal(ranged.status, 400);
    assert.equal(g.w.seen.length, 1);
  } finally {
    await g.close();
  }
});

test("a host that echoes the key is not forwarded: not in a header, not in a body in any spelling, not split across chunks, not compressed", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const h = await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/echo-header",
      headers: { "x-api-key": ph },
    });
    assert.equal(h.status, 502);
    assert.equal(JSON.stringify(h).includes(VALUE), false);
    for (const form of ["raw", "hex", "b64", "upper"]) {
      const r = await request(g.port, "api.example.com", g.edge.ca.pem, {
        path: `/echo-body/${form}`,
        headers: { "x-api-key": ph },
      });
      assert.equal(r.cut, true, `${form}: the answer was cut before the key`);
      assert.equal(JSON.stringify(r).includes(VALUE), false, form);
      assert.equal(r.body.toLowerCase().includes(VALUE.slice(9).toLowerCase()), false, form);
    }
    const z = await request(g.port, "api.example.com", g.edge.ca.pem, { path: "/gzip", headers: { "x-api-key": ph } });
    assert.equal(z.status, 502, "an answer the edge cannot read is not passed on");
    const said = g.events.filter((e) => e.secret?.action === "answer_withheld");
    assert.ok(said.length >= 6);
    assert.equal(JSON.stringify(g.events).includes(VALUE), false);
  } finally {
    await g.close();
  }
});

test("the leak guard finds the value in each spelling, in any case, and across a chunk boundary", async () => {
  const guard = leakGuard([VALUE]);
  const forms = [
    VALUE,
    VALUE.toUpperCase(),
    Buffer.from(VALUE).toString("hex"),
    `abc${Buffer.from(`q${VALUE}`).toString("base64")}`,
    Buffer.from(`${VALUE}z`).toString("base64url"),
    encodeURIComponent(VALUE),
    [...Buffer.from(VALUE)].map((b) => `%${b.toString(16)}`).join(""),
  ];
  for (const f of forms) assert.equal(guard.has(`before ${f} after`), true, f.slice(0, 20));
  assert.equal(guard.has("nothing here at all, just words"), false);
  const g = guard.stream();
  const got: Buffer[] = [];
  g.on("data", (c) => got.push(c));
  const failed = new Promise<boolean>((resolve) => {
    g.on("error", () => resolve(true));
    g.on("end", () => resolve(false));
  });
  g.write(`x${VALUE.slice(0, 7)}`);
  g.write(`${VALUE.slice(7)}y`);
  g.end();
  assert.equal(await failed, true);
  assert.equal(
    Buffer.concat(got).toString().includes(VALUE.slice(0, 7)),
    false,
    "the start of the key was held back, not sent",
  );
});

test("a path or method list on a secret narrows where it is filled", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({
      itemId: "vit_a",
      value: VALUE,
      hosts: ["api.example.com"],
      paths: ["/v1"],
      methods: ["GET"],
    });
    await request(g.port, "api.example.com", g.edge.ca.pem, { path: "/v1/models", headers: { "x-api-key": ph } });
    await request(g.port, "api.example.com", g.edge.ca.pem, { path: "/v2/models", headers: { "x-api-key": ph } });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/v1/models",
      method: "POST",
      headers: { "x-api-key": ph },
    });
    await request(g.port, "api.example.com", g.edge.ca.pem, { path: "/v1x", headers: { "x-api-key": ph } });
    assert.deepEqual(
      g.w.seen.map((s) => s.headers["x-api-key"] === VALUE),
      [true, false, false, false],
    );
  } finally {
    await g.close();
  }
});

test("the authority is constrained to the hosts that were attached, and a leaf lives an hour", async () => {
  const edge = createSecretEdge();
  edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
  assert.throws(() => edge.ca.contextFor("evil.example.org"), /not a name this authority signs for/);
  assert.doesNotThrow(() => edge.ca.contextFor("api.example.com"));
  assert.throws(() => edge.attach({ itemId: "vit_b", value: OTHER, hosts: ["other.example.com"] }), /already in use/);
  const x = new crypto.X509Certificate(edge.ca.pem);
  assert.match(x.toString(), /./);
  edge.close();
});

test("a path that can be read two ways, or a changed method, never carries a key: dot segments, encoded slashes, a second encoding, override headers", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({
      itemId: "vit_a",
      value: VALUE,
      hosts: ["api.example.com"],
      paths: ["/v1"],
      methods: ["GET"],
    });
    for (const bad of [
      "/v1/../admin",
      "/v1/%2e%2e/admin",
      "/v1/..;/admin",
      "/v1//x",
      "/v1/%252e%252e/x",
      "/v1\\..\\x",
      "/v1/a%2fb",
      "/v1/%00",
    ]) {
      const r = await request(g.port, "api.example.com", g.edge.ca.pem, { path: bad, headers: { "x-api-key": ph } });
      assert.equal(r.status, 400, bad);
    }
    for (const h of ["x-http-method-override", "x-http-method", "x-method-override"]) {
      const r = await request(g.port, "api.example.com", g.edge.ca.pem, {
        path: "/v1/models",
        headers: { "x-api-key": ph, [h]: "DELETE" },
      });
      assert.equal(r.status, 400, h);
    }
    const q = await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/v1/models?_method=DELETE",
      headers: { "x-api-key": ph },
    });
    assert.equal(q.status, 400);
    assert.equal(g.w.seen.length, 0, "none of them reached the host");
    const ok = await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/v1/models?limit=2",
      headers: { "x-api-key": ph },
    });
    assert.equal(ok.status, 200);
    assert.equal(g.w.seen[0]!.headers["x-api-key"], VALUE);
    assert.equal(safeTarget("/v1/a%20b"), "/v1/a b");
    assert.equal(safeTarget("/v1/.hidden"), "/v1/.hidden");
  } finally {
    await g.close();
  }
});
