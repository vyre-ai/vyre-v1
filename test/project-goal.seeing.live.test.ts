// A person taken off a project: a closed project's goal is not there for them any more, and no project's goal can be changed by them. An agent for them: host/src/daemon/goal-guard.test.ts. Booted daemon, three people, model stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const DEVICE = { deviceName: "Test browser", deviceClass: "desktop" };
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };
const MARK = "Zebrafinch";

interface Data {
  goal: { id: string; owner: string; status: string; threadId: string; folderId: string };
  tasks: Array<{ taskId: string }>;
  roles: Array<{ id: string; name: string }>;
  link: string;
  task: { id: string };
  projectId?: string;
  recordId?: string;
  project?: { projectId?: string; recordId?: string };
}
type Answer = { status: number; body: string; data: Data };
type As = (cap: string, input?: Record<string, unknown>) => Promise<Answer>;

async function join(d: Daemon, username: string): Promise<As> {
  const roles = (await call(d, "access.roles.list", {})).data.roles as Data["roles"];
  const invite = await call(d, "members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, idempotencyKey: `pgs-invite-${username}` });
  const code = decodeURIComponent(new URL(invite.data.link).pathname.split("/").pop() ?? "");
  const joined = await fetch(`${d.url}/v1/members/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, username, displayName: `${username} Test`, password: "correct horse battery staple 9", keys: KEYS, ...DEVICE }) });
  const token = ((await joined.json()) as { data: { token: string } }).data.token;
  let n = 0;
  return async (cap, input = {}) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ idempotencyKey: `pgs-${username}-${++n}`, ...input }) });
    const json = (await r.json()) as { data: Data };
    return { status: r.status, body: JSON.stringify(json), data: json.data };
  };
}

for (const closed of [true, false])
  test(`a person taken off ${closed ? "a closed" : "an open"} project and its goal`, async () => {
    const d = await boot(seededDir());
    try {
      await connect(d);
      const bea = await join(d, "bea");
      const cal = await join(d, "cal");
      const agent = await newAgent(d, "Juno");
      const made = await call(d, "projects.create", { type: "project", title: "Website", idempotencyKey: "pgs-project" });
      const projectId = (made.data.projectId ?? made.data.project?.projectId) as string;

      const beaId = (await bea("goals.create", { title: "warm up", finish: { kind: "owner", line: "warm up" }, deadline: Date.now() + 86_400_000, leadAgentId: agent.id })).data.goal.owner as string;
      const calId = (await cal("goals.create", { title: "warm up", finish: { kind: "owner", line: "warm up" }, deadline: Date.now() + 86_400_000, leadAgentId: agent.id })).data.goal.owner as string;
      await call(d, "projects.members.set", { projectId, principal: beaId, role: "lead", idempotencyKey: "pgs-bea" });
      await call(d, "projects.members.set", { projectId, principal: calId, role: "lead", idempotencyKey: "pgs-cal" });
      const added = await bea("goals.create", { projectId, title: `${MARK} launch`, finish: { kind: "owner", line: `${MARK} is live` }, deadline: Date.now() + 7 * 86_400_000, leadAgentId: agent.id });
      assert.equal(added.status, 200, added.body);
      const goalId = added.data.goal.id as string;
      if (added.data.goal.status === "draft") assert.equal((await bea("goals.confirm", { goalId })).status, 200);
      const children = [{ key: "a", title: `${MARK} agent step`, why: "w", assigned: { kind: "agent", id: agent.id } }, { key: "b", title: `${MARK} own step`, why: "w", assigned: { kind: "person", id: beaId } }];
      const planned = await bea("goals.plan", { goalId, children });
      assert.equal(planned.status, 200, planned.body);
      const got = (await bea("goals.get", { goalId })).data;
      const threadId = got.goal.threadId as string;
      const taskIds = (got.tasks as Array<{ taskId: string }>).map((t) => t.taskId);
      assert.ok(taskIds.length >= 2, "the plan has its tasks");
      assert.equal((await bea("chat.post", { threadId, body: `${MARK} chat line` })).status, 200);
      // a task under a plan step, the card the goal put up for its owner, and the goal's folder
      const under = await bea("tasks.create", { title: `${MARK} under step`, why: "w", kind: "work", parentTaskId: taskIds[1]!, assigned: { kind: "person", id: beaId } });
      assert.equal(under.status, 200, under.body);
      const underId = under.data.task.id;
      await d.hooks?.pump?.();
      const mine = (await bea("tasks.list", { scope: "mine" })).data.tasks as unknown as Array<{ id: string; title: string }>;
      const card = mine.find((t) => t.title.includes(`paused on ${MARK} launch`))?.id;
      assert.ok(card, "the goal asks its owner about the check-ins");
      const folderId = got.goal.folderId as string;
      assert.ok(folderId, "the goal has a folder");

      // every place that lists or finds things, as Bea
      const places: Array<[string, Record<string, unknown>]> = [["search.query", { q: MARK }], ["goals.list", {}], ["tasks.list", {}], ["tasks.needs_you", {}], ["notifications.list", {}], ["home.page", {}], ["home.activity", {}], ["home.at_risk", {}], ["chat.messages.list", { threadId }], ["goals.get", { goalId }], ["threads.get", { threadId }], ["files.folder.get", { folderId }], ["files.folder.search", { q: MARK }], ["tasks.get", { taskId: underId }], ["search.ask", { q: MARK }], ...taskIds.map((taskId): [string, Record<string, unknown>] => ["tasks.get", { taskId }])];
      const shows = async (): Promise<string[]> => {
        const out: string[] = [];
        for (const [cap, input] of places) {
          const r = await bea(cap, input);
          if (r.status === 200 && r.body.includes(MARK)) out.push(cap);
        }
        return [...new Set(out)];
      };
      const before = await shows();
      assert.ok(before.includes("goals.get") && before.includes("chat.messages.list") && before.includes("tasks.get"), before.join(" "));

      // closed after the plan is made: a lead of a closed project may not add tasks in it (the last test)
      if (closed) assert.equal((await call(d, "access.audience_set", { resource: { type: "record", id: made.data.recordId ?? made.data.project?.recordId }, audience: "added", idempotencyKey: "pgs-closed" })).status, 200);
      await call(d, "projects.members.remove", { projectId, principal: beaId });
      await d.hooks?.pump?.();
      const after = await shows();
      console.log("PGS", closed ? "closed" : "open", "before", before.join(" "), "| after", after.join(" "));
      if (closed) assert.deepEqual(after, [], `still shows it: ${after.join(" ")}`);
      else assert.ok(after.includes("goals.get") && after.includes("chat.messages.list"), `an open project's goal is still seen: ${after.join(" ")}`);

      const whole = async (): Promise<string> => JSON.stringify([(await call(d, "files.folder.get", { folderId })).data, (await call(d, "tasks.get", { taskId: underId })).data, (await call(d, "tasks.get", { taskId: card })).data, (await call(d, "goals.get", { goalId })).data, (await call(d, "chat.messages.list", { threadId })).data, ...(await Promise.all(taskIds.map(async (taskId) => (await call(d, "tasks.get", { taskId })).data)))]);
      const goalsFolderId = (await call(d, "files.folder.get", { folderId })).data.folder.parentId as string;
      const acts: Array<[string, Record<string, unknown>]> = [
        ["goals.update", { goalId, title: "Taken over" }],
        ["goals.plan", { goalId, children: [{ key: "c", title: "Taken over", why: "w", assigned: { kind: "agent", id: agent.id } }] }],
        ["goals.step", { goalId, stepId: "s9", title: "Taken over" }],
        ["goals.criteria.set", { goalId, taskId: taskIds[0]!, criteria: [{ text: "Taken over" }] }],
        ["goals.pause", { goalId }],
        ["goals.resume", { goalId }],
        ["goals.extend", { goalId, deadline: Date.now() + 9 * 86_400_000 }],
        ["goals.mark_stuck", { goalId, reason: "Taken over", options: ["Wait", "Stop"] }],
        ["goals.report", { goalId, summary: "Taken over", done: ["x"], next: ["y"] }],
        ["goals.ask", { goalId, decision: "d", question: "Taken over", options: ["a", "b"] }],
        ["goals.stop", { goalId, reason: "Taken over" }],
        ["goals.finish", { goalId, note: "Taken over" }],
        ["goals.complete", { goalId, retro: { summary: "Taken over", worked: ["x"], didNot: [], playbook: "p" } }],
        ["chat.post", { threadId, body: "Taken over" }],
        // the goal's own card, its folder, a task under a step, a step of its agent, and a call that names too much to look through
        ["tasks.act", { taskId: card, action: "resolved" }],
        ["tasks.act", { taskId: taskIds[0]!, action: "cancel" }],
        ["tasks.act", { taskId: taskIds[0]!, action: "reopen" }],
        ["tasks.update", { taskId: underId, title: "Taken over" }],
        ["tasks.transition", { taskId: underId, to: "canceled" }],
        ["tasks.create", { title: "Taken over", why: "w", parentTaskId: underId, kind: "work", assigned: { kind: "person", id: beaId } }],
        ["files.folder.rename", { folderId, name: "Taken over" }],
        ["files.folder.delete", { folderId }],
        // the folder all goal folders of the project sit in
        ["files.folder.rename", { folderId: goalsFolderId, name: "Taken over" }],
        ["files.folder.delete", { folderId: goalsFolderId }],
        ["chat.post", { threadId, body: "Taken over", blocks: [{ type: "text", v: 1, data: Array.from({ length: 2500 }, (_, n) => "fil_z" + n) }] }],
        ["tasks.update", { taskId: taskIds[0]!, title: "Taken over" }],
        ["tasks.create", { title: "Taken over", parentTaskId: taskIds[0]!, kind: "work", assigned: { kind: "agent", id: agent.id } }],
      ];
      const held = await whole();
      assert.ok(goalsFolderId, "the goal folder has a folder above it");
      const open: string[] = [];
      for (const [cap, input] of acts) {
        const r = await bea(cap, input);
        if (r.status === 200) open.push(cap);
      }
      assert.deepEqual(open, [], `still changes it: ${open.join(" ")}`);
      const now = await whole();
      assert.doesNotMatch(now, /Taken over/);
      assert.equal(JSON.parse(now)[3].goal.status, JSON.parse(held)[3].goal.status, "not paused, stopped or finished");

      // whoever can change the project steers the goal in the owner's place
      for (const [cap, input] of [["goals.pause", { goalId }], ["goals.resume", { goalId }]] as const) {
        const r = await cal(cap, input);
        assert.equal(r.status, 200, `${cap} ${r.body}`);
      }
      const stopped = await cal("goals.stop", { goalId, reason: "Done with it" });
      assert.equal(stopped.status, 200, stopped.body);
    } finally {
      await d.stop();
    }
  });

test("a plan in a closed project that can not take its tasks is refused in words, never as a server error", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const bea = await join(d, "bea");
    const agent = await newAgent(d, "Juno");
    const made = await call(d, "projects.create", { type: "project", title: "Website", idempotencyKey: "pgs-project" });
    const projectId = (made.data.projectId ?? made.data.project?.projectId) as string;
    assert.equal((await call(d, "access.audience_set", { resource: { type: "record", id: made.data.recordId ?? made.data.project?.recordId }, audience: "added", idempotencyKey: "pgs-closed" })).status, 200);
    const goal = { title: "Launch", finish: { kind: "owner", line: "Live" }, deadline: Date.now() + 7 * 86_400_000, leadAgentId: agent.id };
    const beaId = (await bea("goals.create", goal)).data.goal.owner as string;
    await call(d, "projects.members.set", { projectId, principal: beaId, role: "lead", idempotencyKey: "pgs-bea" });
    const added = await bea("goals.create", { ...goal, projectId });
    assert.equal(added.status, 200, added.body);
    const goalId = added.data.goal.id as string;
    if (added.data.goal.status === "draft") assert.equal((await bea("goals.confirm", { goalId })).status, 200);
    const planned = await bea("goals.plan", { goalId, children: [{ key: "a", title: "A step", why: "w", assigned: { kind: "agent", id: agent.id } }] });
    assert.equal(planned.status, 422, planned.body);
    assert.match(planned.body, /The plan could not be made/);
  } finally {
    await d.stop();
  }
});
