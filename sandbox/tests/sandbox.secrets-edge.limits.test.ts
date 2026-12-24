// Keys at the network edge, part three: the authority, the limits, the record of a use and who may use the proxy. Shared rig: edge-helpers.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createEgressProxy } from "../src/index.ts";
import { setKeyUseSink } from "../src/egress-ledger.ts";
import { createEdgeCaUnguardedForTests } from "../src/egress-ca.ts";
import {
  EdgeError,
  createSecretEdge,
  exactHost,
  leakGuard,
  safeTarget,
  writeEdgeTrust,
} from "../src/egress-secrets.ts";
import { VALUE, PUBLIC, world, request, rig, OTHER } from "./edge-helpers.ts";

test("an event carries only the item's own path prefix, never the path the process chose", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"], paths: ["/v1"] });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/v1/bot123456:SECRETTOKEN/send",
      headers: { "x-api-key": ph },
    });
    const filled = g.events.filter((e) => e.secret?.action === "filled");
    assert.deepEqual(
      filled.map((e) => e.secret!.path),
      ["/v1"],
    );
    assert.equal(JSON.stringify(g.events).includes("SECRETTOKEN"), false);
  } finally {
    await g.close();
  }
});

test("a name under an invented suffix is not an allowed host", () => {
  for (const bad of ["db.corp", "x.internal", "foo.localhost", "printer.lan", "a.b.local"])
    assert.equal(exactHost(bad), false, bad);
  assert.equal(exactHost("api.anthropic.com"), true);
});

test("the authority carries a name constraint for exactly the attached hosts, and a leaf for any other name is not made", () => {
  const edge = createSecretEdge();
  edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
  const text = execFileSync("openssl", ["x509", "-noout", "-text"], { input: edge.ca.pem }).toString();
  assert.match(text, /Name Constraints/i);
  assert.match(text, /Permitted/i);
  assert.match(text, /DNS:api\.example\.com/);
  assert.throws(() => edge.ca.contextFor("evil.example.org"), /not a name this authority signs for/);
  edge.close();
});

test("the leak guard also finds a doubly encoded value and the value written in UTF-16", () => {
  const guard = leakGuard([VALUE]);
  assert.equal(guard.has(`x ${encodeURIComponent(encodeURIComponent(VALUE))} y`), true);
  assert.equal(guard.has(Buffer.from(VALUE, "utf16le").toString("latin1")), true);
  assert.equal(guard.has(Buffer.from(VALUE, "utf16le").toString("base64")), true);
});

test("a filled request is reported to the ledger seam, with item, host and method and no path or value", async () => {
  const g = await rig();
  const got: unknown[] = [];
  setKeyUseSink((e) => {
    got.push(e);
  });
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await request(g.port, "api.example.com", g.edge.ca.pem, { path: "/v1/x", headers: { "x-api-key": ph } });
    assert.deepEqual(got, [{ itemId: "vit_a", host: "api.example.com", method: "GET", action: "filled" }]);
  } finally {
    setKeyUseSink(() => undefined);
    await g.close();
  }
});

test("a key is not sent when its use cannot be recorded: the request is refused and the host sees nothing", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    setKeyUseSink(async () => {
      throw new Error("the ledger is down");
    });
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } });
    assert.equal(r.status, 503);
    assert.equal(g.w.seen.length, 0, "nothing was sent");
    assert.equal(
      JSON.stringify(g.events.filter((e) => e.secret?.action === "filled")),
      "[]",
      "and no event says it was filled",
    );
    setKeyUseSink(() => undefined);
    assert.equal(
      (await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } })).status,
      200,
    );
  } finally {
    setKeyUseSink(() => undefined);
    await g.close();
  }
});

test("no key is filled while nothing records its use, and nothing is sent", async () => {
  const g = await rig();
  setKeyUseSink(null);
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } });
    assert.equal(r.status, 503);
    assert.equal(g.w.seen.length, 0);
    setKeyUseSink(() => undefined);
    const ok = await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } });
    assert.equal(ok.status, 200);
  } finally {
    setKeyUseSink(() => undefined);
    await g.close();
  }
});

test("the leak guard finds JSON escapes, entities, wrapped base64 and base64 of hex", () => {
  const guard = leakGuard(["sk-live/abc+def=ghi/jkl012345"]);
  const v = "sk-live/abc+def=ghi/jkl012345";
  assert.equal(guard.has(`x ${v.replace(/\//g, "\\/")} y`), true, "JSON \\/");
  assert.equal(
    guard.has([...v].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("")),
    true,
    "JSON \\uXXXX",
  );
  assert.equal(
    guard.has([...v].map((c) => (/[A-Za-z0-9]/.test(c) ? c : `&#x${c.charCodeAt(0).toString(16)};`)).join("")),
    true,
    "entities",
  );
  assert.equal(guard.has(Buffer.from(Buffer.from(v).toString("hex")).toString("base64")), true, "base64 of hex");
  const b = Buffer.from(`pad${v}`).toString("base64");
  assert.equal(guard.has(b.replace(/(.{8})/g, "$1\r\n")), true, "base64 wrapped");
  assert.equal(guard.has("nothing like it here"), false);
});

test("a method named in the query or in the body of a request that carries a key is refused", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"], places: ["json:k"] });
    for (const path of ["/v1/x?_method=DELETE", "/v1/x?http_method=PUT", "/v1/x?method_override=DELETE"]) {
      const r = await request(g.port, "api.example.com", g.edge.ca.pem, { path, headers: { "x-api-key": ph } });
      assert.equal(r.status, 400, path);
    }
    for (const body of [
      { _method: "DELETE", k: ph },
      { _httpMethod: "PUT", k: ph },
    ]) {
      const r = await request(g.port, "api.example.com", g.edge.ca.pem, {
        method: "POST",
        path: "/v1/x",
        headers: { "content-type": "application/json", "x-api-key": ph },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    const f = await request(g.port, "api.example.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v1/x",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-api-key": ph },
      body: "_method=DELETE&a=1",
    });
    assert.equal(f.status, 400);
    assert.equal(g.w.seen.length, 0);
  } finally {
    await g.close();
  }
});

test("a proxy for one container serves only that client", async () => {
  const w = await world();
  const edge = createSecretEdge();
  const proxy = createEgressProxy({
    allow: ["api.example.com"],
    lookup: PUBLIC,
    secrets: edge,
    allowFrom: ["192.0.2.1"],
    connect: async () => net.connect(w.port, "127.0.0.1"),
  });
  const { port } = await proxy.listen();
  try {
    edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const got = await new Promise<string>((resolve) => {
      const c = net.connect(port, "127.0.0.1");
      let data = "";
      c.on("data", (d) => (data += d));
      c.on("close", () => resolve(data));
      c.on("error", () => resolve(data));
      c.on("connect", () => c.write("CONNECT api.example.com:443 HTTP/1.1\r\nHost: api.example.com:443\r\n\r\n"));
      setTimeout(() => (c.destroy(), resolve(`${data}never closed`)), 3000);
    });
    assert.equal(got, "", "the connection was closed with nothing said");
  } finally {
    await proxy.close();
    w.close();
    edge.close();
  }
});

test("no production file imports the authority that signs for any name", () => {
  const walk = (d: string, out: string[] = []): string[] => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "tests" || e.name === "generated") continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f, out);
      else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/\.test\.|fixtures/.test(f)) out.push(f);
    }
    return out;
  };
  const root = path.resolve(import.meta.dirname, "../..");
  const users = ["sandbox", "modules", "host", "agent", "lib", "kernel"]
    .flatMap((d) => walk(path.join(root, d)))
    .filter((f) => fs.readFileSync(f, "utf8").includes("createEdgeCaUnguardedForTests") && !f.endsWith("egress-ca.ts"));
  assert.deepEqual(users, []);
});

test("an entry with a port allows that host and that port only; an entry without one allows the host on 443 and not on another port", async () => {
  const g = await rig();
  try {
    const withPort = g.edge.attach({ itemId: "vit_p", value: VALUE, hosts: ["api.example.com:8443"] });
    const plain = g.edge.attach({ itemId: "vit_q", value: OTHER, hosts: ["other.example.com"] });
    // host:8443 fills on 8443 ...
    await request(g.port, "api.example.com", g.edge.ca.pem, { port: 8443, headers: { "x-api-key": withPort } });
    assert.equal(g.w.seen[0]!.headers["x-api-key"], VALUE);
    assert.equal(g.w.seen[0]!.host, "api.example.com:8443", "the port is never taken off the request");
    // ... and not on 443, where the host is not one the proxy answers for: the placeholder goes on as text
    await request(g.port, "api.example.com", g.w.ca, { headers: { "x-api-key": withPort } });
    assert.equal(g.w.seen[1]!.headers["x-api-key"], withPort);
    // an entry without a port: 443 fills, 8443 does not
    await request(g.port, "other.example.com", g.edge.ca.pem, { headers: { "x-api-key": plain } });
    assert.equal(g.w.seen[2]!.headers["x-api-key"], OTHER);
    await request(g.port, "other.example.com", g.w.ca, { port: 8443, headers: { "x-api-key": plain } });
    assert.equal(g.w.seen[3]!.headers["x-api-key"], plain);
    // one key's entry is not the other's: the first key is not filled for the second host
    await request(g.port, "other.example.com", g.edge.ca.pem, { headers: { "x-api-key": withPort } });
    assert.equal(g.w.seen[4]!.headers["x-api-key"], withPort);
  } finally {
    await g.close();
  }
});

test("an entry written with :443 is the host on 443; a port outside 1 to 65535 or with a leading zero is not an entry", () => {
  const edge = createSecretEdge();
  assert.doesNotThrow(() => edge.attach({ itemId: "v", value: VALUE, hosts: ["api.example.com:443"] }));
  assert.equal(edge.holdsHost("api.example.com"), true);
  assert.equal(edge.holdsHost("api.example.com:443"), false, "443 is the name alone");
  for (const bad of [
    "api.example.com:0",
    "api.example.com:80",
    "api.example.com:65536",
    "api.example.com:08443",
    "api.example.com:",
    "api.example.com:80:80",
    "api.example.com:x",
  ])
    assert.equal(exactHost(bad), false, bad);
  assert.equal(exactHost("api.example.com:8443"), true);
  edge.close();
});
