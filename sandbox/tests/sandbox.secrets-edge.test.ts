// Keys at the network edge (egress-secrets.ts, egress-ca.ts), part one: a placeholder is filled where the item allows, left everywhere else, and the origin is checked. Shared rig: edge-helpers.ts.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createEgressProxy } from "../src/index.ts";
import type { EgressEvent } from "../src/index.ts";
import {
  EdgeError,
  createSecretEdge,
  exactHost,
  leakGuard,
  safeTarget,
  writeEdgeTrust,
} from "../src/egress-secrets.ts";
import { VALUE, OTHER, PUBLIC, world, tunnel, request, rig, hostOnly } from "./edge-helpers.ts";

test("a request to the host the item allows reaches the real host with the value, and the value is in no event", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    assert.ok(!ph.includes(VALUE) && ph.startsWith("vyre_ph_"));
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, {
      method: "POST",
      path: "/v1/messages?x=1",
      headers: { "x-api-key": ph, authorization: `Bearer ${ph}`, "content-type": "application/json" },
      body: '{"hello":"world"}',
    });
    assert.equal(r.status, 200);
    assert.equal(r.body, "ok 17", "the body arrives whole");
    assert.equal(g.w.seen[0]!.headers["x-api-key"], VALUE);
    assert.equal(g.w.seen[0]!.headers["authorization"], `Bearer ${VALUE}`);
    assert.equal(g.w.seen[0]!.host, "api.example.com");
    assert.deepEqual(g.events.filter((e) => e.secret).map(hostOnly), [
      { host: "api.example.com", itemId: "vit_a", action: "filled", method: "POST" },
    ]);
    assert.equal(JSON.stringify(g.events).includes(VALUE), false);
    assert.equal(JSON.stringify(g.events).includes(ph), false, "nor the placeholder");
    assert.equal(JSON.stringify(g.events).includes("messages"), false, "nor the path the process chose");
  } finally {
    await g.close();
  }
});

test("HTTP Basic: the placeholder stands in the password and is filled inside the encoding", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await request(g.port, "api.example.com", g.edge.ca.pem, {
      headers: { authorization: `Basic ${Buffer.from(`user:${ph}`).toString("base64")}` },
    });
    const got = String(g.w.seen[0]!.headers["authorization"]).replace(/^Basic /, "");
    assert.equal(Buffer.from(got, "base64").toString(), `user:${VALUE}`);
  } finally {
    await g.close();
  }
});

test("a placeholder sent to a host its item does not allow is left as it is, and the attempt is an event with the host", async () => {
  const g = await rig();
  try {
    const a = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    g.edge.attach({ itemId: "vit_b", value: OTHER, hosts: ["other.example.com"] });
    await request(g.port, "other.example.com", g.edge.ca.pem, { headers: { "x-api-key": a } });
    assert.equal(g.w.seen[0]!.headers["x-api-key"], a, "the placeholder reached the host unchanged");
    assert.equal(JSON.stringify(g.w.seen).includes(VALUE), false);
    assert.deepEqual(
      g.events
        .filter((e) => e.secret)
        .map((e) => ({ host: e.host, itemId: e.secret!.itemId, action: e.secret!.action })),
      [{ host: "other.example.com", itemId: "vit_a", action: "withheld" }],
    );
  } finally {
    await g.close();
  }
});

test("a host no secret names is tunnelled untouched: the proxy answers nothing for it, and the placeholder is only text", async () => {
  const g = await rig(["api.example.com", "plain.example.com"]);
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await request(g.port, "plain.example.com", g.w.ca, { headers: { "x-api-key": ph } });
    assert.equal(g.w.seen[0]!.headers["x-api-key"], ph);
    assert.equal(
      g.events.filter((e) => e.secret).length,
      0,
      "the proxy cannot see inside a tunnel, so it says nothing",
    );
  } finally {
    await g.close();
  }
});

test("plain http is never filled: the placeholder goes on as written and the attempt is recorded", async () => {
  const seen: http.IncomingHttpHeaders[] = [];
  const plain = http.createServer((req, res) => {
    seen.push(req.headers);
    res.end("ok");
  });
  await new Promise<void>((r) => plain.listen(0, "127.0.0.1", r));
  const edge = createSecretEdge();
  const events: EgressEvent[] = [];
  const proxy = createEgressProxy({
    allow: ["api.example.com"],
    lookup: PUBLIC,
    secrets: edge,
    connect: async () => net.connect((plain.address() as net.AddressInfo).port, "127.0.0.1"),
    onEvent: (e) => events.push(e),
  });
  try {
    const ph = edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const { port } = await proxy.listen();
    await new Promise<void>((resolve, reject) => {
      const r = http.request(
        {
          host: "127.0.0.1",
          port,
          method: "GET",
          path: "http://api.example.com/x",
          headers: { "x-api-key": ph },
          agent: false,
        },
        (res) => {
          res.resume();
          res.on("end", resolve);
        },
      );
      r.on("error", reject);
      r.end();
    });
    assert.equal(seen[0]!["x-api-key"], ph);
    assert.equal(JSON.stringify(seen).includes(VALUE), false);
    assert.deepEqual(
      events.filter((e) => e.secret).map((e) => e.secret),
      [{ itemId: "vit_a", action: "withheld" }],
    );
  } finally {
    await proxy.close();
    plain.close();
  }
});

test("a streamed answer comes back as it is written, the first event before the second is sent", async () => {
  const g = await rig();
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, {
      path: "/stream",
      headers: { "x-api-key": ph },
    });
    assert.equal(r.body, "data: one\n\ndata: two\n\n");
  } finally {
    await g.close();
  }
});

test("a client that does not trust the edge's authority cannot talk to a held host", async () => {
  const g = await rig();
  try {
    g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    await assert.rejects(() => request(g.port, "api.example.com", g.w.ca), /certificate|issuer|self.signed|unable/i);
  } finally {
    await g.close();
  }
});

test("what the sandbox is given of the authority cannot sign: no file written for it holds a private key, and the certificate's key cannot be had from it", async () => {
  const g = await rig();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edge-trust-"));
  try {
    g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const env = writeEdgeTrust(dir, g.edge);
    for (const f of new Set(Object.values(env))) {
      const text = fs.readFileSync(f, "utf8");
      for (const block of text.match(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g) ?? []) {
        assert.throws(() => crypto.createPrivateKey(block), `a private key could be read from ${path.basename(f)}`);
      }
    }
    // the edge object gives out no key material either
    assert.deepEqual(Object.keys(g.edge.ca).sort(), ["contextFor", "pem"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await g.close();
  }
});

test("the real host's certificate is checked against the system's roots: an unknown authority is a bad gateway and nothing is sent", async () => {
  const untrusted = await world({ trusted: false });
  const g = await rig(["api.example.com"], untrusted);
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } });
    assert.equal(r.status, 502);
    assert.equal(untrusted.seen.length, 0, "nothing reached a host whose certificate nobody vouched for");
  } finally {
    await g.close();
  }
});

test("a valid certificate for the wrong name is refused, with the environment switch that turns checking off set", async () => {
  const wrong = await world({ certName: "somewhere-else.example.org" });
  const g = await rig(["api.example.com"], wrong);
  const was = process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
  process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
  try {
    const ph = g.edge.attach({ itemId: "vit_a", value: VALUE, hosts: ["api.example.com"] });
    const r = await request(g.port, "api.example.com", g.edge.ca.pem, { headers: { "x-api-key": ph } });
    assert.equal(r.status, 502);
    assert.equal(wrong.seen.length, 0);
  } finally {
    if (was === undefined) delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
    else process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = was;
    await g.close();
  }
});
