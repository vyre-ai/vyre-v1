import test from "node:test";
import assert from "node:assert/strict";
import { parseService, serviceHostFor, serviceTokOfHost, serviceTokOf } from "./service-host.ts";

const ID = "sit_0a1b2c3d4e5f60718293a4b5c6d7e8f9";

test("a service host is one label beside the artifact host, and the site's label comes back out of it", () => {
  assert.equal(serviceTokOf(ID), "0a1b2c3d4e5f");
  assert.equal(serviceHostFor("meier-law-firm-a.vyre.run", ID), "0a1b2c3d4e5f-meier-law-firm-s.vyre.run");
  assert.equal(serviceTokOfHost("meier-law-firm-a.vyre.run", "0a1b2c3d4e5f-meier-law-firm-s.vyre.run"), "0a1b2c3d4e5f");
  assert.equal(serviceHostFor("a.localhost:8420", ID), "0a1b2c3d4e5f.s.localhost:8420");
  assert.equal(serviceTokOfHost("a.localhost:8420", "0a1b2c3d4e5f.s.localhost:8420"), "0a1b2c3d4e5f");
  assert.equal(serviceHostFor("a.example.com", ID), "0a1b2c3d4e5f.s.example.com");
  assert.equal(serviceHostFor(null, ID), null);
});

test("another Space's name, the artifact host itself and a short or odd label are not this Space's service host", () => {
  const ah = "meier-a.vyre.run";
  assert.equal(serviceTokOfHost(ah, "0a1b2c3d4e5f-other-s.vyre.run"), null);
  assert.equal(serviceTokOfHost(ah, "meier-a.vyre.run"), null);
  assert.equal(serviceTokOfHost(ah, "0a1b2c3d4e-meier-s.vyre.run"), null);
  assert.equal(serviceTokOfHost(ah, "0A1B2C3D4E5F-meier-s.vyre.run"), "0a1b2c3d4e5f");
  assert.equal(serviceTokOfHost(ah, "x.0a1b2c3d4e5f-meier-s.vyre.run"), null);
  assert.equal(serviceTokOfHost(ah, "0a1b2c3d4e5f-meier-s.vyre.run.evil.com"), null);
});

test("a service is a host and a port, nothing else", () => {
  assert.deepEqual(parseService("host.docker.internal:4460"), { host: "host.docker.internal", port: 4460 });
  assert.deepEqual(parseService("  127.0.0.1:80 "), { host: "127.0.0.1", port: 80 });
  for (const bad of [
    "http://host:80",
    "host",
    "host:0",
    "host:70000",
    "host:80/path",
    "user@host:80",
    "host name:80",
    ":80",
    "host:80x",
  ])
    assert.equal(parseService(bad), null, bad);
});
