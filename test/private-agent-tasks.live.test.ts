// A task given to a private agent is closed like the agent (lead, 22 Dec 2026), on a booted server: its title, its chat, lists, search and counts are there for the agent's person and for whom the agent is
// shared with, and for nobody else, the owner of the Space included. The task of an agent everybody may use stays as open as any task.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join, waitFor } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

let h: Hour;
let bea: Person, cal: Person, dee: Person;
const key = () => globalThis.crypto.randomUUID();

before(async () => {
  h = await bootHour("agenttasks");
  [bea, cal, dee] = (["Bea", "Cal", "Dee"] as const).map((n) =>
    h.person(n, n.toLowerCase(), `${n.toLowerCase()}@firm.test`, `${n.toLowerCase()} horse battery staple 9`),
  ) as [Person, Person, Person];
  for (const p of [bea, cal, dee]) await join(h, p, await invite(h, p.email), { device: "web" });
});
after(async () => {
  await h?.stop();
});

const agent = async (who: Person, name: string, sharing: "me" | "everyone"): Promise<string> =>
  ((await who.call("agents.create", { name, role: "Help.", sharing, idempotencyKey: key() })).agent as { agentId: string }).agentId;
interface Made {
  taskId: string;
  threadId: string;
}
async function give(who: Person, title: string, to: { kind: string; id: string }, more: Record<string, unknown> = {}): Promise<Made> {
  const t = (await who.call("tasks.create", { title, assigned: to, ...more, idempotencyKey: key() })).task as { id: string; threadId?: string };
  assert.ok(t.threadId, "the task has its chat");
  await who.call("chat.post", { threadId: t.threadId, body: `${title} secret line`, idempotencyKey: key() });
  return { taskId: t.id, threadId: t.threadId };
}
const ok = async (who: Person, cap: string, input: Record<string, unknown>): Promise<boolean> => ((await who.attempt(cap, input)) as { ok: boolean }).ok;
/** Every way this person comes across the task: opening it, its chat, lists, counts and search. */
async function finds(who: Person, t: Made, title: string): Promise<string[]> {
  const out: string[] = [];
  if (await ok(who, "tasks.get", { taskId: t.taskId })) out.push("opens the task");
  if (await ok(who, "chat.messages.list", { threadId: t.threadId })) out.push("reads its chat");
  for (const [cap, input] of [["tasks.list", { scope: "all" }], ["search.query", { q: title }], ["chat.history.search", { q: title }]] as const) {
    const said = JSON.stringify(await who.attempt(cap, input));
    if (said.includes(t.taskId) || said.includes(t.threadId) || said.includes(`${title} secret`)) out.push(`finds it with ${cap}`);
  }
  return out;
}
const everything = ["opens the task", "reads its chat"];

test("a private agent's task is there for its person and for nobody else, whoever asks", async () => {
  const diary = await agent(bea, "Diary", "me");
  const t = await give(bea, "Quokka letter", { kind: "agent", id: diary });
  // search fills a moment after the task is made: only once its own person finds it does "a colleague does not" say anything
  const mine = await waitFor(async () => {
    const ways = await finds(bea, t, "Quokka letter");
    return ways.length === 5 ? ways : null;
  }, 20_000, "Bea finds her own task in every way").catch(() => finds(bea, t, "Quokka letter"));
  for (const way of everything) assert.ok(mine.includes(way), `Bea ${way}: ${mine.join(", ")}`);
  for (const way of ["tasks.list", "search.query", "chat.history.search"]) assert.ok(mine.includes(`finds it with ${way}`), `Bea with ${way}: ${mine.join(", ")}`);
  for (const who of [cal, h.owner]) {
    assert.deepEqual(await finds(who, t, "Quokka letter"), [], who.name);
    assert.equal(await ok(who, "chat.post", { threadId: t.threadId, body: "hello", idempotencyKey: key() }), false, `${who.name} can not write in it`);
  }

  await bea.call("access.share", { resource: { type: "agent", id: diary }, subject: { kind: "person", id: dee.personId }, level: "use" });
  const lent = await finds(dee, t, "Quokka letter");
  for (const way of everything) assert.ok(lent.includes(way), `shared with Dee, who ${way}`);
  const hers = await give(dee, "Numbat list", { kind: "agent", id: diary });
  for (const way of everything) assert.ok((await finds(bea, hers, "Numbat list")).includes(way), `Bea ${way} of a task Dee gave her agent`);
  assert.deepEqual(await finds(cal, hers, "Numbat list"), [], "and Cal still finds nothing");
});

test("the task closes when it is given to the private agent later, with what is under it", async () => {
  const diary = await agent(bea, "Ledger", "me");
  const open = await agent(h.owner, "Planner", "everyone");
  const t = await give(bea, "Bilby plan", { kind: "agent", id: open });
  const child = await give(bea, "Dingo part", { kind: "person", id: bea.personId }, { parentTaskId: t.taskId });
  assert.ok((await finds(cal, t, "Bilby plan")).includes("opens the task"), "a team agent's task is open to the team");
  await bea.call("tasks.assign", { taskId: t.taskId, slot: "assigned", to: { kind: "agent", id: diary }, idempotencyKey: key() });
  assert.deepEqual(await finds(cal, t, "Bilby plan"), []);
  assert.deepEqual(await finds(cal, child, "Dingo part"), []);
  assert.ok((await finds(bea, child, "Dingo part")).includes("opens the task"));

  // taken over by an agent of the team, or by Bea herself: what was written while it was private stays closed
  const team = await agent(h.owner, "Clerk", "everyone");
  for (const to of [{ kind: "agent", id: team }, { kind: "person", id: bea.personId }]) {
    await bea.call("tasks.assign", { taskId: t.taskId, slot: "assigned", to, idempotencyKey: key() });
    assert.deepEqual(await finds(cal, t, "Bilby plan"), [], `given on to ${to.kind}`);
  }
});

test("the task of an agent everybody may use is open to the team, until the agent is private", async () => {
  const team = await agent(h.owner, "Helper", "everyone");
  const t = await give(h.owner, "Wombat rota", { kind: "agent", id: team });
  for (const way of everything) assert.ok((await finds(cal, t, "Wombat rota")).includes(way), `Cal ${way}`);
  await h.owner.call("access.unshare", { resource: { type: "agent", id: team }, subject: { kind: "group", id: "grp_everyone" } });
  assert.deepEqual(await finds(cal, t, "Wombat rota"), []);
});

test("a task its person puts into a project is the project's task", async () => {
  const diary = await agent(bea, "Notebook", "me");
  const p = await bea.call("projects.create", { type: "project", title: "Garden", idempotencyKey: key() });
  const t = await give(bea, "Possum fence", { kind: "agent", id: diary });
  assert.deepEqual(await finds(cal, t, "Possum fence"), []);
  await bea.call("tasks.links.add", { taskId: t.taskId, recordId: p.recordId, idempotencyKey: key() });
  for (const way of everything) assert.ok((await finds(cal, t, "Possum fence")).includes(way), `Cal ${way} in the open project`);
});

test("whoever a person puts on a private agent's task sees that task and its chat, nothing else of the agent, until taken off", async () => {
  const diary = await agent(bea, "Drafts", "me");
  const t = await give(bea, "Echidna letter", { kind: "agent", id: diary });
  const other = await give(bea, "Potoroo note", { kind: "agent", id: diary });
  assert.deepEqual(await finds(cal, t, "Echidna letter"), []);
  for (const slot of ["reviewer", "approver"]) {
    await bea.call("tasks.assign", { taskId: t.taskId, slot, to: { kind: "person", id: cal.personId }, idempotencyKey: key() });
    for (const way of everything) assert.ok((await finds(cal, t, "Echidna letter")).includes(way), `Cal as ${slot} ${way}`);
    assert.deepEqual(await finds(cal, other, "Potoroo note"), [], "not the agent's other task");
    assert.equal(await ok(cal, "agents.get", { agentId: diary }), false, "and not the agent");
    assert.deepEqual(await finds(h.owner, t, "Echidna letter"), [], "nor does it open for the owner of the Space");
    await bea.call("tasks.assign", { taskId: t.taskId, slot, to: null, idempotencyKey: key() });
    assert.deepEqual(await finds(cal, t, "Echidna letter"), [], `taken off as ${slot}`);
  }
});

test("somebody named when the task is made sees it, and one in two places keeps it until out of both", async () => {
  const diary = await agent(bea, "Letters", "me");
  const them = { kind: "person", id: cal.personId };
  const t = await give(bea, "Quoll memo", { kind: "agent", id: diary }, { reviewer: them, approver: them });
  for (const way of everything) assert.ok((await finds(cal, t, "Quoll memo")).includes(way), `Cal ${way}`);
  await bea.call("tasks.assign", { taskId: t.taskId, slot: "reviewer", to: null, idempotencyKey: key() });
  assert.ok((await finds(cal, t, "Quoll memo")).includes("opens the task"), "still the approver");
  await bea.call("tasks.assign", { taskId: t.taskId, slot: "approver", to: null, idempotencyKey: key() });
  assert.deepEqual(await finds(cal, t, "Quoll memo"), []);
});
