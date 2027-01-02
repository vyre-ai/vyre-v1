import test from "node:test";
import assert from "node:assert/strict";
import { holdsRole } from "./holds-role.ts";

test("a claimed owner (Owner) and the schema form (rol_owner) both count", () => {
  for (const r of ["Owner", "owner", "rol_owner"]) assert.ok(holdsRole([r], "owner"), r);
  assert.ok(!holdsRole(["Member", "rol_guest"], "owner", "admin"));
  assert.ok(!holdsRole(undefined, "owner"));
});
