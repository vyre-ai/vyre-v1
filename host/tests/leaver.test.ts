// What follows from a person going runs as Vyre itself, and only for that person: any other target keeps the caller's own rights.
import test from "node:test";
import assert from "node:assert/strict";
import { callForLeaver } from "../src/seams/leaver.ts";

const setup = (cap: string, personId = "usr_bob") => {
  const log: string[] = [];
  const answer = (who: string) => async (name: string): Promise<unknown> => {
    log.push(`${who} ${name}`);
    if (name === "devices.list") return { devices: [{ id: "dev_bob" }] };
    if (name === "gate.holds.list")
      return {
        holds: [
          { id: "hld_own", principal: { kind: "person", id: "usr_bob" } },
          { id: "hld_for", principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_bob" },
          { id: "hld_cara", principal: { kind: "person", id: "usr_cara" } },
        ],
      };
    return {};
  };
  const call = callForLeaver(cap, personId, answer("caller"), answer("vyre"));
  const who = async (name: string, input: unknown): Promise<string> => {
    await call(name, input);
    return log.at(-1)!.split(" ")[0]!;
  };
  return { call, who };
};
const bob = { kind: "person", id: "usr_bob" };
const cara = { kind: "person", id: "usr_cara" };

test("a device is ended by Vyre only when it came up in that person's own list", async () => {
  for (const cap of ["members.suspend", "members.remove"]) {
    const { who } = setup(cap);
    assert.equal(await who("devices.revoke", { deviceId: "dev_bob" }), "caller", "not listed yet");
    assert.equal(await who("devices.list", { person: "usr_cara" }), "caller");
    assert.equal(await who("devices.revoke", { deviceId: "dev_bob" }), "caller", "somebody else's list proves nothing");
    assert.equal(await who("devices.list", { person: "usr_bob" }), "vyre");
    assert.equal(await who("devices.revoke", { deviceId: "dev_bob" }), "vyre");
    assert.equal(await who("devices.revoke", { deviceId: "dev_cara" }), "caller");
    assert.equal(await who("devices.revoke", {}), "caller");
  }
});

test("a removal takes the roles and groups of that person and nobody else's, and gives none", async () => {
  const { who } = setup("members.remove");
  assert.equal(await who("access.roles.unassign", { subject: bob, roleId: "rol_1" }), "vyre");
  assert.equal(await who("access.groups.remove_member", { groupId: "grp_1", member: bob }), "vyre");
  assert.equal(await who("access.roles.unassign", { subject: cara, roleId: "rol_1" }), "caller");
  assert.equal(await who("access.roles.unassign", { subject: { kind: "agent", id: "usr_bob" }, roleId: "rol_1" }), "caller");
  assert.equal(await who("access.groups.remove_member", { groupId: "grp_1", member: cara }), "caller");
  for (const c of ["access.roles.assign", "access.groups.add_member", "members.suspend", "files.delete"])
    assert.equal(await who(c, { subject: bob, member: bob, personId: "usr_bob" }), "caller", c);
});

test("a removal sees and drops only what that person asked for, or an agent for them", async () => {
  const { call, who } = setup("members.remove");
  assert.equal(await who("gate.deny", { holdId: "hld_own", mode: "drop" }), "caller", "not listed yet");
  const seen = (await call("gate.holds.list", {})) as { holds: { id: string }[] };
  assert.deepEqual(seen.holds.map((h) => h.id), ["hld_own", "hld_for"]);
  assert.equal(await who("gate.deny", { holdId: "hld_own", mode: "drop" }), "vyre");
  assert.equal(await who("gate.deny", { holdId: "hld_for", mode: "drop" }), "vyre");
  assert.equal(await who("gate.deny", { holdId: "hld_cara", mode: "drop" }), "caller");
  assert.equal(await who("gate.deny", { holdId: "hld_own", mode: "changes" }), "caller", "only dropping");
  assert.equal(await who("gate.approve", { holdId: "hld_own" }), "caller");
});

test("a suspension ends devices and touches no role, group or request", async () => {
  const { who } = setup("members.suspend");
  assert.equal(await who("access.roles.unassign", { subject: bob }), "caller");
  assert.equal(await who("access.groups.remove_member", { member: bob }), "caller");
  assert.equal(await who("gate.holds.list", {}), "caller");
  assert.equal(await who("gate.deny", { holdId: "hld_own", mode: "drop" }), "caller");
});

test("any other work, or a target that is no person, keeps the caller's rights", async () => {
  assert.equal(await setup("members.reactivate").who("devices.list", { person: "usr_bob" }), "caller");
  assert.equal(await setup("members.remove", "").who("devices.list", { person: "" }), "caller");
  assert.equal(await setup("members.remove", "agt_1").who("devices.list", { person: "agt_1" }), "caller");
});
