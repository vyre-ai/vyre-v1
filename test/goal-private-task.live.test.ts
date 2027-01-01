// A private goal (no project) keeps what it is about private: its task, in lists, search and the event list, is its people\x27s. An admin and a colleague find nothing of it.
process.env["VYRE_DEV_LICENSE"] = "1";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line
let h: Hour, ann: Person, bob: Person;
let k = 0;
const MARK = /Kestrel|Zebraword/;
const person = async (id: string): Promise<Person> => {
  const roles = ((await h.owner.call("access.roles.list")) as Any).roles as Any[];
  const p = h.person(id, id, `${id}@firm.test`, `${id} horse battery staple 9`);
  const inv = (await h.owner.call("members.invites.create", { role: roles.find((r) => r.name === "Member").id, email: p.email, idempotencyKey: `inv-${id}` })) as Any;
  await join(h, p, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
  await assistantReady(p);
  return p;
};
before(async () => { h = await bootHour("goal-private-task"); ann = await person("ann"); bob = await person("bob"); }, { timeout: 300_000 });
after(async () => { await h.stop(); });

const said = async (p: Any, cap: string, input: Any): Promise<string> => {
  const r = (await p.attempt(cap, input)) as Any;
  return JSON.stringify(r.ok ? r.data : "");
};
const events = async (p: Any): Promise<string> => {
  let cursor: string | undefined, all = "";
  for (let i = 0; i < 40; i++) {
    const r = (await p.attempt("events.list", { limit: 200, ...(cursor && { cursor }) })) as Any;
    assert.ok(r.ok, JSON.stringify(r.error));
    all += JSON.stringify(r.data.events);
    cursor = r.data.nextCursor ?? r.data.cursor;
    if (!cursor || !r.data.events.length) break;
  }
  return all;
};

test("nobody outside a private goal finds its title or finish line through its task", { timeout: 600_000 }, async () => {
  const made = (await ann.call("goals.create", { title: "Buy Kestrel Ltd", finish: { kind: "owner", line: "Zebraword signed" }, deadline: Date.now() + 9e8, leadAgentId: h.agentId, start: true, idempotencyKey: "gpt-1" })) as Any;
  const taskId = made.goal.rootTaskId as string;
  assert.ok(taskId, "a started goal has its task");
  // search learns of it a moment later: asked until the owner finds it
  for (const end = Date.now() + 60_000; !MARK.test((await said(ann, "search.query", { q: "Kestrel" })).replace(/"(q|query)":"[^"]*"/g, "")); ) assert.ok(Date.now() < end, "the owner finds it in search");
  assert.match(await said(ann, "tasks.get", { taskId }), MARK, "the owner reads it");
  assert.match(await said(ann, "tasks.list", { scope: "all" }), MARK);
  assert.match(await events(ann), MARK, "the owner\x27s events name it");
  const threadId = (((await ann.call("tasks.get", { taskId })) as Any).task ?? {}).threadId as string;
  assert.ok(threadId, "the task has its chat");
  assert.equal(((await ann.attempt("threads.get", { threadId })) as Any).ok, true, "the owner opens it");
  for (const [who, p] of [["admin", h.owner], ["colleague", bob]] as const) {
    for (const [cap, input] of [["tasks.get", { taskId }], ["tasks.history", { taskId }], ["tasks.list", { scope: "all" }], ["tasks.list", { scope: "company" }], ["tasks.index", {}], ["search.query", { q: "Kestrel" }], ["search.query", { q: "Zebraword" }], ["home.page", { page: "home" }]] as const)
      assert.doesNotMatch((await said(p, cap, input)).replace(/"(q|query)":"[^"]*"/g, ""), MARK, `${who} ${cap}`);
    assert.doesNotMatch(await events(p), MARK, `${who} events.list`);
    for (const cap of ["threads.get", "chat.messages.list"]) assert.equal(((await (p as Any).attempt(cap, { threadId })) as Any).ok, false, `${who} ${cap} of the task's chat`);
    const edit = (await (p as Any).attempt("tasks.update", { taskId, title: "mine now", idempotencyKey: `gpt-e${++k}` })) as Any;
    assert.equal(edit.ok, false, `${who} tasks.update`);
  }
});
