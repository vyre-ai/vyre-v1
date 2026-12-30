// The order a page shows roles in is the server's own: the two lists are held together here, because a screen may not import from modules/access.
import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_IDS } from "../modules/access/projections.ts";
import { ROLE_ORDER } from "../ui/src/v2/settings/role-order.ts";

test("the order of roles on a page is the server's own", () => {
  assert.deepEqual([...ROLE_ORDER], [...ROLE_IDS]);
});
