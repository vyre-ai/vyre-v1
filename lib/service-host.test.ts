import test from "node:test";
import assert from "node:assert/strict";
import { isServiceSlug, parseService, serviceHostFor, serviceSlugOfHost, slugOfName } from "./service-host.ts";

test("a service host is <name>-<slug> beside the artifact host, and the slug comes back out of it", () => {
  assert.equal(serviceHostFor("larkin-law-firm-a.vyre.run", "docs"), "larkin-law-firm-docs.vyre.run");
  assert.equal(serviceSlugOfHost("larkin-law-firm-a.vyre.run", "larkin-law-firm-docs.vyre.run"), "docs");
  assert.equal(serviceSlugOfHost("larkin-a.vyre.run", "larkin-doc-studio.vyre.run"), "doc-studio");
  assert.equal(serviceHostFor("a.localhost:8420", "docs"), "docs.s.localhost:8420");
  assert.equal(serviceSlugOfHost("a.localhost:8420", "docs.s.localhost:8420"), "docs");
  assert.equal(serviceHostFor("a.example.com", "docs"), "docs.s.example.com");
  assert.equal(serviceSlugOfHost("a.example.com", "docs.s.example.com"), "docs");
  assert.equal(serviceHostFor(null, "docs"), null);
  assert.equal(serviceHostFor("larkin-a.vyre.run", "Docs"), null, "a slug is lower case");
});

test("another Space's name, the Space's own name, the artifact host and a bad slug are not this Space's service host", () => {
  const ah = "larkin-a.vyre.run";
  assert.equal(serviceSlugOfHost(ah, "other-docs.vyre.run"), null);
  assert.equal(serviceSlugOfHost(ah, "larkin.vyre.run"), null);
  assert.equal(
    serviceSlugOfHost(ah, "larkin-a.vyre.run"),
    null,
    "-a is the artifact host, a one-letter slug is no slug",
  );
  assert.equal(serviceSlugOfHost(ah, "larkin-x.vyre.run"), null);
  assert.equal(serviceSlugOfHost(ah, "larkin-docs.vyre.run.evil.com"), null);
  assert.equal(serviceSlugOfHost(ah, "x.larkin-docs.vyre.run"), null);
  assert.equal(serviceSlugOfHost(ah, "larkin--docs.vyre.run"), null);
  assert.equal(serviceSlugOfHost(ah, "larkin-docs-.vyre.run"), null);
  assert.equal(serviceSlugOfHost(ah, `larkin-${"x".repeat(21)}.vyre.run`), null);
  assert.equal(serviceSlugOfHost(ah, "LARKIN-DOCS.vyre.run"), "docs");
});

test("a slug is 2 to 20 letters, digits and single hyphens; one is made from a name", () => {
  for (const ok of ["docs", "d2", "doc-studio", "a-b-c", "x".repeat(20)]) assert.equal(isServiceSlug(ok), true, ok);
  for (const bad of ["", "d", "x".repeat(21), "Docs", "-docs", "docs-", "do--cs", "do cs", "do_cs", "dócs"])
    assert.equal(isServiceSlug(bad), false, bad);
  assert.equal(slugOfName("Document Studio"), "document-studio");
  assert.equal(slugOfName("The Very Long Name Of A Document Studio"), "the-very-long-name-o");
  assert.equal(slugOfName("!!"), "");
  assert.equal(slugOfName("A"), "");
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
