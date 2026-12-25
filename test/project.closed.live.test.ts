// A project closed to the people added is closed everywhere: someone outside gets, from every call that names it, what a project that does not exist gets.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assistantReady, bootHour, twoMembers } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
let h: Any, a: Any, b: Any, P: Any, Open: Any;
const MISSING = "prj_00000000000000000000000000";

const ask = async (p: Any, cap: string, input: Any, read: boolean): Promise<Any> => {
  const r = await p.attempt(cap, read ? input : { idempotencyKey: `closed-${++k}`, ...input });
  return r.ok ? { data: r.data } : { code: r.error.code, message: r.error.message };
};
const spent = (projectId: string, person: string, id: string): void => {
  h.d.db.run(
    "INSERT INTO engine_tool_cost (id, turn_id, thread_id, project_id, agent_id, person_id, tool, cost_micros, estimated, at, provider_key, unknown_cost) VALUES (?, NULL, NULL, ?, NULL, ?, 'closed-tool', 900000000, 0, ?, NULL, 0)",
    id, projectId, person, Date.now(),
  );
};

before(async () => {
  h = await bootHour("project-closed");
  ({ a, b } = await twoMembers(h));
  await assistantReady(a);
  await assistantReady(b);
  P = await a.call("projects.create", { type: "project", title: "Fire Carl", idempotencyKey: `closed-${++k}` });
  Open = await a.call("projects.create", { type: "project", title: "Picnic", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  spent(P.projectId, a.personId, "c_closed_1");
  await a.call("access.audience_set", { resource: { type: "record", id: P.recordId }, audience: "added", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
}, { timeout: 300_000 });
after(async () => { await h.stop(); });

const READS: Array<[string, Any]> = [
  ["projects.get", {}], ["projects.members.list", {}], ["engine.spend.by_project", {}], ["projects.plan", {}], ["projects.overview", {}],
  ["projects.overview_get", {}], ["projects.overview_doc.get", {}], ["projects.overview_doc.history", {}], ["projects.links.list", {}],
  ["projects.live_block.query", {}], ["projects.crew", {}], ["projects.teammates.list", {}], ["engine.crew.repo.get", {}],
];
const WRITES: Array<[string, Any]> = [
  ["projects.set", { health: "off_track" }], ["projects.archive", {}], ["projects.unarchive", {}], ["projects.post_update", { text: "x" }],
  ["projects.update.draft", {}], ["projects.stages.set", { stages: [{ key: "a", title: "A" }] }],
];

test("someone outside a closed project gets what a project that does not exist gets", { timeout: 200_000 }, async () => {
  const differs: string[] = [];
  for (const [list, read] of [[READS, true], [WRITES, false]] as const)
    for (const [cap, extra] of list) {
      const closed = await ask(b, cap, { projectId: P.projectId, ...extra }, read);
      const missing = await ask(b, cap, { projectId: MISSING, ...extra }, read);
      if (JSON.stringify(closed).replaceAll(P.projectId, MISSING) !== JSON.stringify(missing))
        differs.push(`${cap}: closed ${JSON.stringify(closed).slice(0, 160)} / missing ${JSON.stringify(missing).slice(0, 160)}`);
    }
  assert.deepEqual(differs, []);
});

test("no list an outsider can ask for names the closed project or its money", { timeout: 100_000 }, async () => {
  for (const [cap, input] of [["projects.list", {}], ["engine.spend.by_space", {}], ["goals.list", { scope: "space" }], ["goals.list", { scope: "project", projectId: P.projectId }], ["goals.count", { projectId: P.projectId }], ["goals.project_budgets", { projectId: P.projectId }], ["threads.list_with_state", {}]] as Array<[string, Any]>) {
    const got = JSON.stringify(await ask(b, cap, input, true));
    assert.ok(!got.includes("Fire Carl") && !got.includes("900000000"), `${cap}: ${got.slice(0, 300)}`);
  }
  // Home reads the money of all projects with this one call, as any member: it is answered, and not refused
  const money = await ask(b, "engine.spend.by_space", {}, true);
  assert.deepEqual(money.data?.byProject, [], JSON.stringify(money));
});

test("the owner and the person added keep the project; an open project stays open", { timeout: 100_000 }, async () => {
  for (const [who, name] of [[a, "maker"], [h.owner, "Space owner"]] as const) {
    const got = await ask(who, "engine.spend.by_project", { projectId: P.projectId }, true);
    assert.equal(got.data?.totalMicros, 900000000, `${name}: ${JSON.stringify(got)}`);
    const all = await ask(who, "engine.spend.by_space", {}, true);
    assert.equal(all.data?.byProject.find((x: Any) => x.projectId === P.projectId)?.micros, 900000000, `${name}, all projects: ${JSON.stringify(all)}`);
  }
  assert.ok((await ask(b, "projects.members.list", { projectId: Open.projectId }, true)).data, "open project members");
  await a.call("projects.members.set", { projectId: P.projectId, principal: b.personId, role: "guest", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  for (const [cap, extra] of READS.slice(0, 3)) {
    const got = await ask(b, cap, { projectId: P.projectId, ...extra }, true);
    assert.ok(got.data, `added person ${cap}: ${JSON.stringify(got)}`);
  }
});


test("a person added only on the record page can use the project", { timeout: 100_000 }, async () => {
  const R = await a.call("projects.create", { type: "project", title: "Quiet Room", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  const resource = { type: "record", id: R.recordId };
  await a.call("access.audience_set", { resource, audience: "added", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  assert.equal((await ask(b, "projects.get", { projectId: R.projectId }, true)).code, "permission.not_found");
  await a.call("access.share", { resource, subject: { kind: "person", id: b.personId }, level: "view", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  for (const [cap, extra] of READS.slice(0, 4)) {
    const got = await ask(b, cap, { projectId: R.projectId, ...extra }, true);
    assert.ok(got.data, `person added on the record ${cap}: ${JSON.stringify(got)}`);
  }
  // they can see it but not change it: told what they lack, not that it is missing
  assert.equal((await ask(b, "projects.archive", { projectId: R.projectId }, false)).code, "permission.no_grant");
});

test("opening the record again opens the project", { timeout: 100_000 }, async () => {
  const R = await a.call("projects.create", { type: "project", title: "Back Again", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  const resource = { type: "record", id: R.recordId };
  await a.call("access.audience_set", { resource, audience: "added", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  assert.equal((await ask(b, "projects.members.list", { projectId: R.projectId }, true)).code, "permission.not_found");
  await a.call("access.audience_set", { resource, audience: "space", idempotencyKey: `closed-${++k}` });
  await h.d.hooks!.pump();
  const got = await ask(b, "projects.members.list", { projectId: R.projectId }, true);
  assert.ok(got.data, JSON.stringify(got));
});
