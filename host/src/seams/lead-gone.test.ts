import test from "node:test";
import assert from "node:assert/strict";
import { fail } from "../routes/errors.ts";
import { giveLeadBack, leadGone } from "./lead-gone.ts";
import type { LeadGoneDeps } from "./lead-gone.ts";

function world(o: { owner?: string; active?: string[]; refuse?: string } = {}) {
  const set: Array<{ project: string; to: string; by: string; role: string }> = [];
  const warned: unknown[] = [];
  const d = {
    call: async () => ({ projects: ["prj_a", "prj_b"] }),
    access: () => ({
      info: (id: string) => ({ p: { status: (o.active ?? ["usr_maker", "usr_boss"]).includes(id) ? "active" : "suspended" } }),
      resource: () => ({ owner_id: o.owner ?? "usr_maker" }),
    }),
    spaceOwner: () => "usr_boss",
    asPerson: async (_cap: string, i: { projectId: string; principal: string; role: string }, by: string) => {
      if (o.refuse && i.projectId === "prj_a") throw fail(o.refuse as never, "t", { message: "No." }); // what the door throws (host/src/invoke.ts)
      set.push({ project: i.projectId, to: i.principal, by, role: i.role });
    },
    warn: (_m: string, a: unknown) => warned.push(a),
  } as unknown as LeadGoneDeps;
  return { d, set, warned };
}
const lead = (project: string, who: string) => ({ project, to: who, by: who, role: "lead" });

test("the one who owns the project leads it again, with their own right", async () => {
  const w = world();
  await giveLeadBack(w.d);
  assert.deepEqual(w.set, [lead("prj_a", "usr_maker"), lead("prj_b", "usr_maker")]);
});

test("an owner who is suspended, or is an agent, gives way to the owner of the company; when that one can not either, nobody is asked", async () => {
  for (const o of [{ active: ["usr_boss"] }, { owner: "agt_x", active: ["agt_x", "usr_boss"] }]) {
    const w = world(o);
    await giveLeadBack(w.d);
    assert.deepEqual(w.set.map((s) => s.to), ["usr_boss", "usr_boss"]);
  }
  const none = world({ active: [] });
  await giveLeadBack(none.d);
  assert.deepEqual([none.set, none.warned.length], [[], 2]);
});

test("a project that refuses is logged and does not hold up the next one; a fault is thrown, so it is tried again", async () => {
  const w = world({ refuse: "validation.precondition_failed" });
  await giveLeadBack(w.d);
  assert.deepEqual([w.set, w.warned.length], [[lead("prj_b", "usr_maker")], 1]);
  await assert.rejects(giveLeadBack(world({ refuse: "internal.unavailable" }).d));
});

test("it looks when an agent is deleted and when a group changes, not at every other change of access", async () => {
  const w = world();
  const c = leadGone(w.d).consumers[0]!;
  const hear = async (name: string, what?: string): Promise<number> => {
    const before = w.set.length;
    if (c.on.includes(name)) await c.run({} as never, { name, payload: { what } } as never);
    return w.set.length - before;
  };
  assert.deepEqual([await hear("agent.deleted"), await hear("access.changed", "group"), await hear("access.changed", "membership"), await hear("access.changed", "role")], [2, 2, 0, 0]);
});
