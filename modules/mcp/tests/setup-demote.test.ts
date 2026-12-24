// A giver who was moved down: the daemon passes `manages` (host/src/daemon/daemon.ts) as the access snapshot's own answer to "does this person hold access.manage", so the grant stops at the next call,
// with no wait for its end. This uses the same expression against a real snapshot, and the door's read of the grant.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import { harness } from "../fixtures/harness.ts";
import { ensure } from "../projections.ts";
import { putSetup, setupGrantFor } from "../setup-grant.ts";
import type { McpCaller } from "../../../agent/src/mcp/types.ts";

const GIVER = "usr_ali";
const AGENT = "agt_simba";

test("a giver moved from Admin to Member stops the grant at the next call", () => {
  const snap = new AccessSnapshot();
  snap.putRole({ id: "rol_admin", clearance: 3, perms: ["records.read", "access.manage"], name: "Admin" });
  snap.putRole({ id: "rol_member", clearance: 1, perms: ["records.read"], name: "Member" });
  snap.putPrincipal({ id: GIVER, kind: "person", status: "active", name: "Ali" });
  snap.addPrincipalRole({ holder: GIVER, role: "rol_admin" });
  // the line the daemon passes beside `active`
  const manages = (person: string): boolean => snap.info(person)?.perms.has("access.manage") === true;

  const hn = harness();
  ensure(hn.db);
  putSetup(hn.db, AGENT, GIVER, true, GIVER, hn.clock.t);
  const caller = {
    kind: "outside",
    principal: { kind: "agent", id: AGENT },
    actingFor: GIVER,
    sessionId: "ses_1",
    space: "spc_mcptest",
  } as unknown as McpCaller;
  const o = { db: hn.db, now: () => hn.clock.t, manages };

  assert.equal(setupGrantFor(o, caller), true, "an admin's grant holds");
  snap.removePrincipalRole({ holder: GIVER, role: "rol_admin" });
  snap.addPrincipalRole({ holder: GIVER, role: "rol_member" });
  assert.equal(setupGrantFor(o, caller), false, "moved down: stopped at once, the day is not waited out");
  snap.removePrincipalRole({ holder: GIVER, role: "rol_member" });
  snap.addPrincipalRole({ holder: GIVER, role: "rol_admin" });
  assert.equal(setupGrantFor(o, caller), true, "moved back up while the day still stands: it holds again");
});
