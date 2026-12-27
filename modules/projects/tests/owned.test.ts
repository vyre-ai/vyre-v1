// The removal wizard's host calls for projects (members.owned): the projects a person leads, and handing the lead over through the module's own capabilities.
// @reads /modules/projects/impl.ts
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { hostCalls } from "../impl.ts";

test("owned_by lists the projects the person leads, also when their names can not be read", async () => {
  const warned: string[] = [];
  const ctx = {
    db: { all: () => [{ projectId: "prj_1" }, { projectId: "prj_2" }] },
    log: { warn: (_: string, x: { projectId: string }) => warned.push(x.projectId) },
  } as unknown as Ctx;
  const out = await hostCalls["projects.owned_by"](ctx, { person: "usr_a" });
  assert.equal(out.projects.count, 2);
  assert.deepEqual(out.projects.ids, ["prj_1", "prj_2"]);
  assert.deepEqual(
    out.projects.sample.map((x) => x.title),
    ["prj_1", "prj_2"],
  );
  assert.deepEqual(warned, ["prj_1", "prj_2"], "and the log says so");
});

test("the hand-over is told who leads a project, not only that the person started it", async () => {
  const project = (projectId: string, createdBy: string): Record<string, string> => ({ projectId, recordId: "rec_1", createdBy });
  const seat = (projectId: string, principal: string, role: string): Record<string, string> => ({ projectId, principal, role });
  const rows: Record<string, unknown[]> = {
    projects_project: [project("prj_started", "usr_a"), project("prj_leads", "usr_b"), project("prj_in", "usr_b")],
    projects_member: [seat("prj_started", "usr_a", "member"), seat("prj_started", "usr_b", "lead"), seat("prj_leads", "usr_a", "lead"), seat("prj_in", "usr_a", "member")],
  };
  const ctx = { db: { all: (sql: string) => rows[/FROM (\w+)/.exec(sql)![1]!] ?? [] } } as unknown as Ctx;
  const out = await hostCalls["projects.owned_things"](ctx, { person: "usr_a" });
  assert.deepEqual(
    out.projects.map((p) => [p.projectId, p.theirs, p.led]),
    [["prj_started", true, false], ["prj_leads", true, true], ["prj_in", false, false]],
  );
});

test("reassign gives each project the new lead and removes the old one, as the caller", async () => {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const ctx = {
    db: { all: () => [{ projectId: "prj_1" }] },
    call: async (cap: string, input: Record<string, unknown>) => {
      calls.push({ cap, input });
      return {};
    },
  } as unknown as Ctx;
  assert.equal(
    await hostCalls["projects.reassign_owned"](ctx, {
      person: "usr_a",
      kind: "projects",
      action: "reassign",
      to: "usr_b",
    }),
    1,
  );
  assert.deepEqual(
    calls.map((c) => c.cap),
    ["projects.members.set", "projects.members.remove"],
  );
  assert.deepEqual(calls[0]!.input, {
    projectId: "prj_1",
    principal: "usr_b",
    role: "lead",
    idempotencyKey: "own-usr_a-prj_1",
  });
  assert.deepEqual(calls[1]!.input, { projectId: "prj_1", principal: "usr_a" });
  assert.equal(
    await hostCalls["projects.reassign_owned"](ctx, { person: "usr_a", kind: "projects", action: "retain" }),
    0,
  );
  assert.equal(calls.length, 2);
});

test("a project is without a lead when every one who leads it is an agent or a group that is gone; one person, one agent or group that is there, or nobody yet, and it is not", async () => {
  const seats = [
    ["prj_gone", "agt_gone"], ["prj_both", "agt_gone"], ["prj_both", "agt_here"], ["prj_person", "agt_gone"], ["prj_person", "usr_a"], ["prj_here", "agt_here"],
    ["prj_no_group", "grp_gone"], ["prj_group", "grp_here"], ["prj_mixed", "agt_gone"], ["prj_mixed", "grp_gone"], ["prj_half", "agt_gone"], ["prj_half", "grp_here"], ["prj_person_group", "grp_gone"], ["prj_person_group", "usr_a"],
  ];
  const asked: unknown[] = [];
  const ctx = {
    db: { all: () => seats.map(([projectId, principal]) => ({ projectId, principal })) },
    call: async (cap: string, i: { input?: { ids: string[] }; groupId?: string }) => {
      asked.push([cap, i.input?.ids ?? i.groupId]);
      if (i.groupId === "grp_gone") throw Object.assign(new Error("gone"), { error: { code: "validation.not_found", message: "no such group" } });
      return { gone: ["agt_gone"] };
    },
  } as unknown as Ctx;
  assert.deepEqual(await hostCalls["projects.leaderless"](ctx), { projects: ["prj_gone", "prj_no_group", "prj_mixed"] });
  assert.deepEqual(asked, [["host.hook.call.agents.gone", ["agt_gone", "agt_here"]], ["access.groups.get", "grp_gone"], ["access.groups.get", "grp_here"]], "each is asked for once");
});
