// Watchdog's rules on a booted Server Space, through the door each person uses: a member gives rules in plain words, the server's clock reads them as that member, the member alone is told, once, and a
// suspended member's rules read nothing more.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { assistantReady, bootHour, join } from "./support/member-hour.ts";
import type { Hour, Person } from "./support/member-hour.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let shift = 0,
  k = 0;
let h: Hour, ben: Person;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `wdr-${++k}` });
const own = (cap: string, input: Any = {}): Promise<Any> => h.owner.call(cap, { ...key(), ...input }) as Promise<Any>;
const asBen = async (cap: string, input: Any = {}): Promise<Any> => {
  const r = (await ben.attempt(cap, { ...key(), ...input })) as Any;
  assert.ok(r.ok, `${cap}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const refused = async (cap: string, input: Any): Promise<string> => {
  const r = (await ben.attempt(cap, { ...key(), ...input })) as Any;
  return r.ok ? "ok" : String(r.error.code);
};
const look = async (): Promise<void> => {
  shift += 3 * 60_000;
  await h.d.hooks!.runPeriodic("watchdog.watch");
};
const told = (l: Any): Any[] => l.notifications.filter((n: Any) => n.kind === "rule.broken");

before(
  async () => {
    h = await bootHour("watchdog-rules", { now: () => Date.now() + shift });
    const roles = (await own("access.roles.list")).roles as Any[];
    ben = h.person("ben", "ben", "ben@firm.test", "ben horse battery staple 9");
    const inv = await own("members.invites.create", { role: roles.find((r) => r.name === "Member").id, email: ben.email });
    await join(h, ben, decodeURIComponent(new URL(inv.link).pathname.split("/").pop()!), { device: "web" });
    await assistantReady(ben);
  },
  { timeout: 300_000 },
);
after(async () => {
  await h.stop();
});

test("a member's rules are read as that member and told to them once", { timeout: 300_000 }, async () => {
  const { projectId, recordId, channelId } = await asBen("projects.create", { type: "project", title: "Northwind intake" });
  const add = async (text: string, where: Any): Promise<Any> => (await asBen("watchdog.rules.add", { text, ...where })).rule;
  const tasks = await add("Tell me if there are at least 2 open tasks", { projectId });
  const money = await add("Tell me if spending passes $300 in a day", { projectId });
  assert.equal(money.checks, "Spending in this project is more than $300 in one day");
  const { thread } = await asBen("chat.start", { kind: "chat", agentIds: [h.agentId], title: "Budget", scopeType: "project", scopeId: projectId });
  const chat = await add("Tell me if spending in this chat passes $5 in a week", { threadId: thread.threadId });
  const loose = await asBen("threads.start", { kind: "chat", agentIds: [h.agentId], title: "Loose", projectId });
  const inLoose = await add("Tell me if spending in this chat passes $5 in a week", { threadId: loose.thread.threadId });
  assert.equal(inLoose.projectId, projectId, "a chat that only names its project");
  await asBen("watchdog.rules.remove", { ruleId: inLoose.ruleId });
  await h.d.hooks!.pump();
  const main = h.d.db.all("SELECT t.id AS id FROM chat_thread t JOIN chat_channel c ON c.mainThread = t.id WHERE c.id = ?", channelId)[0] as { id: string };
  const inMain = await add("Tell me if spending in this chat passes $5 in a week", { threadId: main.id });
  assert.equal(inMain.projectId, projectId, "the main chat a real project is made with");
  await asBen("watchdog.rules.remove", { ruleId: inMain.ruleId });
  const whole = (await own("watchdog.rules.add", { text: "Never spend more than $900 a month" })).rule;

  assert.equal(await refused("watchdog.rules.add", { text: "Never spend more than $900 a month" }), "permission.no_grant", "the whole Space is an admin's");
  assert.equal(await refused("watchdog.rules.add", { text: "Tell me if a client is angry", projectId }), "validation.bad_input");

  const state = async (): Promise<Record<string, string>> =>
    Object.fromEntries([
      ...(await asBen("watchdog.rules.list", { threadId: thread.threadId })).rules,
      ...(await own("watchdog.rules.list")).rules,
    ].map((r: Any) => [r.ruleId, r.state]));
  await look();
  const all = (last: string) => ({ [tasks.ruleId]: last, [money.ruleId]: "ok", [chat.ruleId]: "ok", [whole.ruleId]: "ok" });
  assert.deepEqual(await state(), all("ok"), "every kind of rule was really read");

  for (const title of ["Call Aina", "Send the deck"]) await asBen("tasks.create", { title, assigned: { kind: "person", id: tasks.by }, recordId });
  await look();
  await look();
  assert.deepEqual(await state(), all("broken"));
  const mine = told(await asBen("notifications.list"));
  assert.equal(mine.length, 1);
  assert.match(mine[0].title, /^Watchdog: \d+ tasks are open$/);
  assert.equal(mine[0].body, "Your rule: Tell me if there are at least 2 open tasks");
  assert.deepEqual(told(await own("notifications.list")), [], "nobody else is told");

  await own("members.suspend", { personId: tasks.by });
  await look();
  const after = Object.fromEntries((await own("watchdog.rules.list", { projectId })).rules.map((r: Any) => [r.ruleId, r.state]));
  assert.equal(after[money.ruleId], "unreadable", "a suspended member's rule reads nothing");
  assert.equal(after[whole.ruleId], "ok", "and the others go on");
});
