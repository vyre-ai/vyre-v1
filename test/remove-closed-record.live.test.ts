// An admin removes somebody who is named as owner on a record the admin can not open. That record stays as it is, its name is not told, and the removal goes through with everything else handed on.
import test from "node:test";
import assert from "node:assert/strict";
import { seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import { as, join } from "./support/people.ts";

test("a record closed to the admin does not stop a removal", { timeout: 200_000 }, async (t) => {
  const up = await hold(seededDir());
  t.after(() => up.child.kill("SIGKILL"));
  const owner = as(up.d, up.d.token);
  const ada = await join(up.d, owner, "Admin", "ada", "ada");
  const noah = await join(up.d, owner, "Member", "noah", "noah");
  const [a, n] = [as(up.d, ada.token), as(up.d, noah.token)];
  const make = async (name: string): Promise<string> => {
    const made = await n("records.create", { type: "company", fields: { name, owner: noah.id } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    return made.data.record.id;
  };
  const before = await make("Open One");
  const closed = await make("Quiet Co");
  const after = await make("Open Two");
  assert.equal((await n("access.audience_set", { resource: { type: "record", id: closed }, audience: "me" })).status, 200);
  assert.equal((await a("records.get", { type: "company", recordId: closed })).status, 403, "the admin can not open it");

  const out = await a("members.remove", { personId: noah.id, plan: [] });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.ok(!JSON.stringify(out.data).includes("Quiet Co"), "its name is not told");
  for (const id of [before, after]) assert.equal((await a("records.get", { type: "company", recordId: id })).data.record?.fields?.owner, ada.id, "the open ones are handed on");
  assert.equal((await a("records.get", { type: "company", recordId: closed })).status, 403, "and the closed one is still closed to the admin");
});
