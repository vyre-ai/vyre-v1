// A task a person makes in no project is for the people on it only (ticket 765): another member does not find it in Search, open it or open its chat. Booted daemon, the owner and two members.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const DEVICE = { deviceName: "Test browser", deviceClass: "desktop" };
const KEYS = { personKeyByPassword: "cGVyc29uLWJ5LXBhc3N3b3Jk", publicKey: "cHVibGljLWtleQ==", privateKeyWrapped: "cHJpdmF0ZS13cmFwcGVk", spaceKeys: [{ epoch: 1, wrapped: "c3BhY2Uta2V5LTE=" }] };
const MARK = "Zebrafinch";

interface Data {
  goal: { id: string; owner: string; status: string; threadId: string };
  task: { id: string; threadId?: string };
  tasks: Array<{ id: string; title: string; threadId?: string }>;
  roles: Array<{ id: string; name: string }>;
  link: string;
  projectId?: string;
  recordId?: string;
  project?: { projectId?: string; recordId?: string };
}
type Answer = { status: number; body: string; data: Data };
type As = (cap: string, input?: Record<string, unknown>) => Promise<Answer>;

async function join(d: Daemon, username: string): Promise<As> {
  const roles = (await call(d, "access.roles.list", {})).data.roles as Data["roles"];
  const invite = await call(d, "members.invites.create", { role: roles.find((r) => r.name === "Member")!.id, idempotencyKey: `alone-invite-${username}` });
  const code = decodeURIComponent(new URL(invite.data.link).pathname.split("/").pop() ?? "");
  const joined = await fetch(`${d.url}/v1/members/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, username, displayName: `${username} Test`, password: "correct horse battery staple 9", keys: KEYS, ...DEVICE }) });
  const token = ((await joined.json()) as { data: { token: string } }).data.token;
  let n = 0;
  return async (cap, input = {}) => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ idempotencyKey: `alone-${username}-${++n}`, ...input }) });
    const json = (await r.json()) as { data: Data };
    return { status: r.status, body: JSON.stringify(json), data: json.data };
  };
}

/** Which of the ways in show this person the words. */
async function shows(as: As, word: string, ids: { taskId: string; threadId: string }): Promise<string[]> {
  const ways: Array<[string, Record<string, unknown>]> = [["search.query", { q: word }], ["search.ask", { q: word }], ["tasks.get", { taskId: ids.taskId }], ["tasks.list", {}], ["tasks.list", { scope: "mine" }], ["tasks.needs_you", {}], ["notifications.list", {}], ["home.page", {}], ["home.activity", {}], ["threads.get", { threadId: ids.threadId }], ["chat.messages.list", { threadId: ids.threadId }]];
  const out: string[] = [];
  for (const [cap, input] of ways) {
    const r = await as(cap, input);
    // a search answer repeats what was asked: only what it found counts
    if (r.status === 200 && JSON.stringify(r.data ?? {}).replaceAll(`"q":"${word}"`, "").replaceAll(`"query":"${word}"`, "").includes(`${word} `)) out.push(cap);
  }
  return out;
}

test("a task in no project is for the people on it", async () => {
  const d = await boot(seededDir());
  try {
    await connect(d);
    const bea = await join(d, "bea");
    const cal = await join(d, "cal");
    const agent = await newAgent(d, "Juno");
    const warm = { title: "warm up", finish: { kind: "owner", line: "warm up" }, deadline: Date.now() + 86_400_000, leadAgentId: agent.id };
    const beaId = (await bea("goals.create", warm)).data.goal.owner;
    const calId = (await cal("goals.create", warm)).data.goal.owner;
    const first = await call(d, "goals.create", { ...warm, idempotencyKey: "alone-warm" });
    assert.equal(first.status, 200, JSON.stringify(first));
    const me = (first.data as Data).goal.owner;

    const made = await call(d, "tasks.create", { title: `${MARK} pay review`, summary: `${MARK} note inside`, why: "w", kind: "work", assigned: { kind: "person", id: me }, idempotencyKey: "alone-task" });
    assert.equal(made.status, 200, JSON.stringify(made));
    const taskId = (made.data as Data).task.id;
    await d.hooks?.pump?.();
    const threadId = ((await call(d, "tasks.get", { taskId })).data.task as Data["task"]).threadId as string;
    assert.ok(threadId, "the task has a chat");
    const posted = await call(d, "chat.post", { threadId, body: `${MARK} chat line`, idempotencyKey: "alone-line" });
    assert.equal(posted.status, 200, JSON.stringify(posted));
    const under = await call(d, "tasks.create", { title: `${MARK} below`, why: "w", kind: "work", parentTaskId: taskId, assigned: { kind: "person", id: me }, idempotencyKey: "alone-under" });
    assert.equal(under.status, 200, JSON.stringify(under));
    const underId = (under.data as Data).task.id;
    await d.hooks?.pump?.();
    const ids = { taskId, threadId };
    const below = { taskId: underId, threadId };

    assert.deepEqual(await shows(bea, MARK, ids), [], "another member finds nothing");
    assert.deepEqual(await shows(bea, MARK, below), [], "nor what is under it");
    const own = JSON.stringify((await call(d, "search.query", { q: MARK })).data);
    assert.ok(own.includes(taskId), "its maker finds it");
    assert.equal((await call(d, "chat.messages.list", { threadId })).status, 200, "its maker reads the chat");

    const assigned = await call(d, "tasks.assign", { taskId, slot: "assigned", to: { kind: "person", id: beaId }, idempotencyKey: "alone-give" });
    assert.equal(assigned.status, 200, JSON.stringify(assigned));
    await d.hooks?.pump?.();
    const seen = await shows(bea, MARK, ids);
    for (const way of ["search.query", "tasks.get", "tasks.list", "chat.messages.list"]) assert.ok(seen.includes(way), `whoever it is given to reads it through ${way}: ${seen.join(", ")}`);
    assert.ok((await shows(bea, MARK, below)).includes("tasks.get"), "and what is under it");
    assert.equal((await bea("chat.post", { threadId, body: `${MARK} from bea` })).status, 200, "and writes in its chat");
    assert.deepEqual(await shows(cal, MARK, ids), [], "a third member still finds nothing");

    assert.equal((await call(d, "tasks.assign", { taskId, slot: "assigned", to: { kind: "person", id: calId }, idempotencyKey: "alone-take" })).status, 200);
    await d.hooks?.pump?.();
    assert.deepEqual(await shows(bea, MARK, ids), [], "taken off, it is closed again");
    assert.deepEqual(await shows(bea, MARK, below), [], "what is under it too");
    assert.ok((await shows(cal, MARK, ids)).includes("tasks.get"));

    // put into an open project, it opens to that project
    const project = await call(d, "projects.create", { type: "project", title: "Website", idempotencyKey: "alone-project" });
    const projectId = (project.data.projectId ?? project.data.project?.projectId) as string;
    const recordId = (project.data.recordId ?? project.data.project?.recordId ?? (await call(d, "projects.get", { projectId })).data.project?.recordId) as string;
    const filed = await call(d, "tasks.links.add", { taskId, recordId, idempotencyKey: "alone-file" });
    assert.equal(filed.status, 200, JSON.stringify(filed));
    await d.hooks?.pump?.();
    assert.ok((await shows(bea, MARK, ids)).includes("tasks.get"), "in a project it is the project's");

    // the card a goal in no project puts up
    const goal = await cal("goals.create", { title: "Heron launch", finish: { kind: "owner", line: "live" }, deadline: Date.now() + 7 * 86_400_000, leadAgentId: agent.id });
    assert.equal(goal.status, 200, goal.body);
    if (goal.data.goal.status === "draft") assert.equal((await cal("goals.confirm", { goalId: goal.data.goal.id })).status, 200);
    await d.hooks?.pump?.();
    // the check-in fails on its own time, and the card follows it
    const asked = async () => (await cal("tasks.list", { scope: "mine" })).data.tasks.find((t) => t.title.includes("paused on Heron"));
    let card = await asked();
    for (const until = Date.now() + 20_000; !card && Date.now() < until; card = await asked()) {
      await new Promise((r) => setTimeout(r, 100));
      await d.hooks?.pump?.();
    }
    assert.ok(card, "the goal asks its owner about the check-ins");
    const cardIds = { taskId: card.id, threadId: card.threadId ?? goal.data.goal.threadId };
    const theirs = await Promise.all([bea("search.query", { q: "Heron" }), bea("tasks.list", {}), bea("notifications.list", {}), bea("home.page", {})]);
    for (const r of theirs) assert.ok(!JSON.stringify(r.data ?? {}).includes(card.id), "another member does not meet the card");
    assert.equal((await bea("tasks.get", { taskId: card.id })).status, 404);
    assert.equal((await cal("tasks.act", { taskId: card.id, action: "resolved" })).status, 200, "the person it asks answers it");
  } finally {
    await d.stop();
  }
});
