import test from "node:test";
import assert from "node:assert/strict";
import { narrowsAccess } from "../src/daemon/access.ts";

const made = (id: string): { type: string; payload: unknown } => ({ type: "resource.created", payload: { id } });

test("only new things take nothing away; a re-registration, any other change and a handler\x27s own write may", () => {
  const has = (id: string): boolean => id === "old";
  assert.equal(narrowsAccess([made("a"), made("b")], has), false);
  assert.equal(narrowsAccess([made("a"), made("old")], has), true);
  assert.equal(narrowsAccess([made("a"), { type: "grant.revoked", payload: {} }], has), true);
  assert.equal(narrowsAccess([], has), true);
});
