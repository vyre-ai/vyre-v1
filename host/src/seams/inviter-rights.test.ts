// The question put to the door before an invitation gives a role or a group must need the very permission that giving them by hand needs.
import { test } from "node:test";
import assert from "node:assert/strict";
import access from "../../../manifests/access.ts";
import { ASKED } from "./inviter-rights.ts";

test("asking whether somebody may give roles needs the same permission as giving a role and adding to a group", () => {
  const perm = (name: string) => access.capabilities.find((c) => c.name === name)?.permission;
  assert.ok(perm(ASKED));
  assert.equal(perm("access.roles.assign"), perm(ASKED));
  assert.equal(perm("access.groups.add_member"), perm(ASKED));
});
