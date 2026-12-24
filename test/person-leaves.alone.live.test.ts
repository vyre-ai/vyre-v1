// Who may take somebody out, and that it is whole: a role that may remove people and nothing else is enough, for a person and for an agent, and somebody who leaves by themselves always gets out.
import assert from "node:assert/strict";
import { call, say, waitFor } from "./memory-live-kit.ts";
import { api, join, ok } from "./member-key-kit.ts";
import { breaks, gone, live, openAgent, ownerOf } from "./support/person-leaves-world.ts";

live("somebody whose role may remove people and nothing else removes a person completely", async (d, w) => {
  await ok(d, d.token, "access.roles.assign", { roleId: w.office, subject: { kind: "person", id: w.eli.personId } });
  const r = await api(d, w.eli.token, "members.remove", { personId: w.dana.personId, plan: [], idempotencyKey: "narrow-1" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await w.state(), gone(w));
  // the right to remove opens nothing else
  const ada = await join(d, "ada");
  for (const [cap, input] of [
    ["devices.list", { person: ada.personId }],
    ["access.roles.unassign", { roleId: "rol_member", subject: { kind: "person", id: w.eli.personId } }],
  ] as const)
    assert.equal((await api(d, w.eli.token, cap, { ...input, idempotencyKey: `narrow-${cap}` })).status, 403, cap);
});

live("an agent whose role may remove people and nothing else does it after one yes", async (d, w) => {
  await ok(d, d.token, "access.roles.assign", { roleId: w.office, subject: { kind: "agent", id: w.agent.id } });
  void say(d, w.agent.id, `TOOL members_remove ${JSON.stringify({ personId: w.dana.personId, plan: [] })}`, "narrow-say").catch(() => null);
  const hold = await waitFor(async () => w.rows("SELECT * FROM gate_holds WHERE cap_name = 'members.remove' AND task_id LIKE 'tsk_%'")[0] ?? null, 30_000);
  const yes = await call(d, "tasks.act", { taskId: hold["task_id"], action: "approve", idempotencyKey: "narrow-yes" });
  assert.equal(yes.status, 200, JSON.stringify(yes.data));
  assert.deepEqual(await w.state(), gone(w));
  assert.deepEqual(w.rows("SELECT cap_name FROM gate_holds WHERE state = 'held'"), [], "no second question");
});

live("somebody who leaves by themselves gets out, also when their agents can not be handed over", async (d, w) => {
  const id = await openAgent(d, w);
  breaks(d, `"ownerId" ON agents_agent`);
  const r = await api(d, w.dana.token, "spaces.leave", { confirm: true, idempotencyKey: "leave-1" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(ownerOf(w, id), w.dana.personId, "the fault was real: the agent did not move");
  const end = await w.state();
  assert.deepEqual([end.status, end.answersDana], ["removed", false]);
});
