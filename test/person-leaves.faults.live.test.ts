// Somebody is removed or suspended and one part of it fails. They are locked out all the same, nobody counts as removed too early, and a second try finishes it.
import assert from "node:assert/strict";
import { call } from "./memory-live-kit.ts";
import { api, ok } from "./member-key-kit.ts";
import { breaks, gone, live, openAgent, ownerOf, repaired, type Row } from "./support/person-leaves-world.ts";

for (const cap of ["members.remove", "members.suspend"] as const)
  live(`${cap}: a device that can not be ended leaves the person locked out, and a second try ends it`, async (d, w) => {
    const input = cap === "members.remove" ? { personId: w.dana.personId, plan: [] } : { personId: w.dana.personId };
    breaks(d, "revoked_at ON devices_session");
    const first = await call(d, cap, { ...input, idempotencyKey: "fault-1" });
    assert.notEqual(first.status, 200, "it says that it did not finish");
    const half = await w.state();
    assert.deepEqual([half.status, half.answersDana, half.member], ["suspended", false, "suspended"]);
    repaired(d);
    const again = await call(d, cap, { ...input, idempotencyKey: "fault-2" });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    const end = await w.state();
    if (cap === "members.remove") assert.deepEqual(end, gone(w));
    else assert.deepEqual([end.status, end.answersDana, end.liveDevices], ["suspended", false, 0]);
  });

live("a private chat's helper that can not be handed over stops the removal, and a second try hands it over", async (d, w) => {
  breaks(d, `"ownerId" ON agents_agent WHEN OLD.name = 'ChatOnly'`);
  const first = await call(d, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "helper-1" });
  assert.notEqual(first.status, 200, "it says that it did not finish");
  const half = await w.state();
  assert.deepEqual([half.status, half.answersDana, half.member], ["suspended", false, "suspended"], "locked out, and not counted as removed");
  repaired(d);
  const again = await call(d, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "helper-2" });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.deepEqual(await w.state(), gone(w));
});

live("a removal that stopped halfway is still in the list of people, and another admin finishes it", async (d, w) => {
  const id = await openAgent(d, w);
  await ok(d, d.token, "access.roles.assign", { roleId: "rol_admin", subject: { kind: "person", id: w.eli.personId } });
  breaks(d, `"ownerId" ON agents_agent`);
  const first = await call(d, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "half-1" });
  assert.notEqual(first.status, 200, "it says that it did not finish");
  await d.hooks?.pump?.();
  const { people } = await ok(d, d.token, "members.list", { status: "suspended" });
  assert.ok((people as Row[]).some((p) => p["id"] === w.dana.personId), "still listed");
  repaired(d);
  const again = await api(d, w.eli.token, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "half-2" });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.deepEqual(await w.state(), gone(w));
  assert.notEqual(ownerOf(w, id), w.dana.personId, "the agent has a new person");
});
