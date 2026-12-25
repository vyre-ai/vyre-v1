import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeImportedText as clean } from "./import-text.ts";

test("a long odd line does not hold the server up", () => {
  const long = (unit: string) => unit.repeat(Math.ceil(1_000_000 / unit.length));
  const query = "https://a.example/?" + Array.from({ length: 60_000 }, (_, i) => `token${i}=x`).join("&");
  for (const unit of ["</system>", query, "<system>", "<system ", "eyJ-", "a.", "a://x:", "token "]) {
    const from = process.hrtime.bigint();
    clean(long(unit));
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    assert.ok(ms < 5000, `${JSON.stringify(unit.slice(0, 30))} took ${Math.round(ms)} ms`);
  }
});

test("blocks and signed tokens are still cut", () => {
  assert.equal(clean("a <system>secret <system>x</system> b <Instructions x=1>y</instructions> c"), "a  b  c");
  assert.equal(clean("a <system>x</system> b <developer>never closed"), "a  b");
  for (const said of ["see eyJhbGci.eyJzdWIi.c2ln now", "x.eyJhbGci.eyJzdWIi.c2ln.", "t-eyJhbGci.eyJzdWIi.c2ln"])
    assert.ok(!clean(said).includes("c2ln"), clean(said));
});
