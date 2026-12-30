// One chat with each agent (29 Dec 2026): the chat carries the agent's name and nothing else, and everything else the person has with that agent alone is a thread beside it.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers, periodic } from "../impl.ts";
import { renameMains } from "../handlers/agent-main.ts";
import { threadErase } from "../handlers/purge.ts";
import { NAMED, followWords, startFresh } from "../handlers/fresh-context.ts";
import { titleFromRequest } from "../../../lib/chat-name.ts";
import { addAgent, addMember, insertMessage, insertThread, ensure, threadBy } from "../projections.ts";
import { DANA, DRAFTER, INTAKE, MAYA, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
let n = 0;
const k = () => `o${++n}`;

const world = () =>
  harness({
    calls: {
      "agents.get": (i) => ({ agent: { id: i["agentId"], name: i["agentId"] === INTAKE ? "Intake" : "Drafter" } }),
      "access.principals.get": (i) => ({ principal: { name: (i["principal"] as { id: string }).id === INTAKE ? "Intake" : "Someone" } }),
      "engine.turns.list": () => ({ turns: [] }),
      "files.resolve": () => ({ file: null }),
    },
  });
const main = async (hn: Harness, who = DANA): Promise<Loose> => (await h["threads.main"]!(hn.person(who), { agentId: INTAKE, idempotencyKey: k() })).thread;
/** A chat already there, as an older version left it. */
function chat(hn: Harness, o: { title: string; people?: string[]; agents?: string[]; project?: string; parent?: string; left?: string }): string {
  ensure(hn.db);
  const t = insertThread(hn.ctx, { kind: "chat", title: o.title, starter: DANA, listed: true, projectId: o.project, parentThreadId: o.parent });
  for (const p of o.people ?? [DANA]) addMember(hn.ctx, t.id, p, p === DANA ? "owner" : "member");
  for (const a of o.agents ?? [INTAKE]) addAgent(hn.ctx, t.id, { agentId: a, mode: "lead", addedBy: DANA });
  if (o.left !== undefined) {
    addMember(hn.ctx, t.id, o.left);
    hn.db.run("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ? AND principal = ?", t.id, o.left);
  }
  return t.id;
}
const say = (hn: Harness, id: string, at: number) => {
  const m = insertMessage(hn.ctx, id, { author: DANA, kind: "text", body: "please draft the engagement letter for the new client" });
  hn.db.run("UPDATE chat_message SET createdAt = ? WHERE id = ?", at, m.id);
};
const threads = async (hn: Harness, who = DANA, extra: Loose = {}): Promise<Loose> => h["threads.list_with_state"]!(hn.person(who), { agentId: INTAKE, state: "all", ...extra });
const titles = (out: Loose): string[] => (out.threads as Loose[]).map((t) => t.title).sort();

test("an agent's threads are the person's older chats with it and what carried on from their chat, never the chat itself", async () => {
  const hn = world();
  const older = chat(hn, { title: "Old question" });
  const latest = chat(hn, { title: "Latest talk" });
  say(hn, older, 1000);
  say(hn, latest, 2000);
  assert.equal((await main(hn)).threadId, latest);
  chat(hn, { title: "Side job", parent: latest });
  const out = await threads(hn);
  assert.equal(out.main, latest);
  assert.deepEqual(titles(out), ["Old question", "Side job"]);
  assert.equal(out.total, 2);
  assert.equal(typeof (out.threads as Loose[])[0]!.lineKind, "string");
  assert.deepEqual(contractErrors("threads.list_with_state", "out", out), []);
});

test("a chat with anyone else in it, now or before, is never listed, nor another agent's, a project's or somebody else's", async () => {
  const hn = world();
  await main(hn);
  chat(hn, { title: "Maya's own", people: [MAYA] });
  await main(hn, MAYA);
  chat(hn, { title: "With Maya", people: [DANA, MAYA] });
  chat(hn, { title: "Maya was here", left: MAYA });
  chat(hn, { title: "Two agents", agents: [INTAKE, DRAFTER] });
  chat(hn, { title: "Drafter only", agents: [DRAFTER] });
  chat(hn, { title: "In a project", project: "prj_alpha" });
  chat(hn, { title: "Maya alone", people: [MAYA] });
  chat(hn, { title: "Just ours" });
  assert.deepEqual(titles(await threads(hn)), ["Just ours"]);
  assert.deepEqual(titles(await threads(hn, MAYA)), ["Maya alone"]);
});

test("a chat the person put away is not a thread, and a person with no chat yet has no main one", async () => {
  const hn = world();
  await main(hn);
  const other = chat(hn, { title: "Put away" });
  await h["threads.archive"]!(hn.person(DANA), { threadId: other, idempotencyKey: k() });
  assert.deepEqual(titles(await threads(hn)), []);
  assert.equal((await threads(hn, MAYA)).main, undefined);
});

test("only a person asks for them, and not together with a project or a parent chat", async () => {
  const hn = world();
  const agent = { ...hn.ctx, principal: { ...hn.ctx.principal, kind: "agent" } } as Harness["ctx"];
  await assert.equal(await failure(() => h["threads.list_with_state"]!(agent, { agentId: INTAKE })), "validation.precondition_failed");
  await assert.equal(await failure(() => threads(hn, DANA, { projectId: "prj_alpha" })), "validation.bad_input");
  await assert.equal(await failure(() => threads(hn, DANA, { parentThreadId: "thr_x" })), "validation.bad_input");
});

test("the chat takes the agent's name when it becomes the main one, and one that already had a topic gets it back", async () => {
  const hn = world();
  const older = chat(hn, { title: "Engagement letter" });
  assert.equal((await main(hn)).title, "Intake");
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "A topic an earlier version gave it", older);
  assert.equal((await main(hn)).title, "Intake");
});

test("no topic and no typed name ever replaces the agent's name", async () => {
  const hn = world();
  const mine = await main(hn);
  say(hn, mine.threadId, 1000);
  const made = await h["chat.title_make"]!(hn.person(DANA), { threadId: mine.threadId, idempotencyKey: k() });
  assert.equal(made.made, false);
  await assert.equal(await failure(() => h["threads.update"]!(hn.person(DANA), { threadId: mine.threadId, title: "Mine", idempotencyKey: k() })), "validation.precondition_failed");
  assert.equal(threadBy(hn.db, mine.threadId)!.title, "Intake");
});

test("chats named before this, and never opened since, get the agent's name when the server next starts", async () => {
  const hn = world();
  const mine = await main(hn);
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Engagement letter", mine.threadId);
  await periodic["chat.main_names"].run(hn.ctx);
  assert.equal(threadBy(hn.db, mine.threadId)!.title, "Intake");
});

test("a chat somebody else was once in never becomes the main one, and neither does one another agent was in", async () => {
  const hn = world();
  const left = chat(hn, { title: "Maya was here", left: MAYA });
  const two = chat(hn, { title: "Drafter was here", agents: [INTAKE, DRAFTER] });
  hn.db.run("UPDATE chat_thread_agent SET deleted_at = 1 WHERE thread = ? AND agentId = ?", two, DRAFTER);
  const got = (await main(hn)).threadId;
  assert.ok(got !== left && got !== two);
  assert.deepEqual(titles(await threads(hn)), []);
  assert.equal(threadBy(hn.db, left)!.title, "Maya was here");
});

test("a person who may not see an agent can not ask for its threads", async () => {
  const hn = harness({ calls: { "access.check": () => ({ decision: { effect: "deny" } }) } });
  await assert.equal(await failure(() => threads(hn)), "validation.not_found");
});

test("chats that belong to a channel, a record or something else are not threads", async () => {
  const hn = world();
  await main(hn);
  for (const [column, value] of [["channelId", "chn_x"], ["recordId", "rec_x"], ["scopeType", "run"]] as const)
    hn.db.run(`UPDATE chat_thread SET ${column} = ? WHERE id = ?`, value, chat(hn, { title: column }));
  assert.deepEqual(titles(await threads(hn)), []);
});

const found = async (hn: Harness, query: string, who = DANA): Promise<Loose[]> =>
  (await h["chat.search"]!(hn.person(who), { q: query, mode: "keyword" })).hits as Loose[];

test("a name the main chat had is kept: search finds the chat by it, for that person only, and the next line carries it", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  say(hn, mine, 1000);
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Pricing for spring", mine);
  await periodic["chat.main_names"].run(hn.ctx);
  assert.equal(threadBy(hn.db, mine)!.title, "Intake");
  assert.deepEqual((await found(hn, "spring")).map((x) => [x.threadId, x.snippet]), [[mine, "Pricing for spring"]]);
  addMember(hn.ctx, mine, MAYA);
  assert.deepEqual(await found(hn, "spring", MAYA), []);
  hn.db.run("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ? AND principal = ?", mine, MAYA);
  startFresh(hn.ctx, mine, DANA, "Intake");
  const line = hn.db.all("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", mine) as Array<{ body: string }>;
  assert.deepEqual(line.map((l) => l.body), [`${NAMED}Pricing for spring`]);
});

test("a kept name made from words that are then deleted goes with them", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  const m = insertMessage(hn.ctx, mine, { author: DANA, kind: "text", body: "please draft the engagement letter for the new client" });
  const made = titleFromRequest(m.body)!;
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", made, mine);
  await periodic["chat.main_names"].run(hn.ctx);
  assert.equal((await found(hn, "engagement")).some((x) => x.snippet === made), true);
  followWords(hn.ctx, { id: m.id, thread: mine, body: m.body }, null);
  assert.equal((await found(hn, "engagement")).some((x) => x.snippet === made), false);
});

const kept = (hn: Harness): number => Number((hn.rows("SELECT COUNT(*) AS n FROM chat_former_name")[0] as { n: number }).n);
/** A main chat an earlier version had named for its topic, after the server has started on this one. */
async function onceNamed(hn: Harness, title: string): Promise<string> {
  const mine = (await main(hn)).threadId as string;
  say(hn, mine, 1000);
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", title, mine);
  await periodic["chat.main_names"].run(hn.ctx);
  return mine;
}
const linesOf = (hn: Harness, id: string): string[] => (hn.db.all("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", id) as Array<{ body: string }>).map((l) => l.body);

test("an old name finds only a chat the person can still read", async () => {
  const hn = world();
  const mine = await onceNamed(hn, "Pricing for spring");
  hn.db.run("UPDATE chat_thread_member SET deleted_at = 1 WHERE thread = ? AND principal = ?", mine, DANA);
  assert.deepEqual(await found(hn, "spring"), []);
});

test("the line carries only that person's own old name", async () => {
  const hn = world();
  const mine = await onceNamed(hn, "Pricing for spring");
  addMember(hn.ctx, mine, MAYA);
  startFresh(hn.ctx, mine, MAYA, "Intake");
  assert.doesNotMatch(JSON.stringify(linesOf(hn, mine)), /Pricing for spring/);
});

test("a renamed agent's old name is not kept as if a person had chosen it", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  say(hn, mine, 1000);
  renameMains(hn.ctx, { payload: { agentId: INTAKE, name: "Front Desk" } });
  assert.equal(threadBy(hn.db, mine)!.title, "Front Desk");
  assert.deepEqual(await found(hn, "Intake"), []);
  startFresh(hn.ctx, mine, DANA, "Front Desk");
  assert.doesNotMatch(JSON.stringify(linesOf(hn, mine)), /Above: Intake/);
});

test("a chat deleted for good takes its old names with it", async () => {
  const hn = world();
  const mine = await onceNamed(hn, "Pricing for spring");
  assert.equal(kept(hn), 1);
  await threadErase(hn.person(DANA), { threadId: mine } as Parameters<typeof threadErase>[1]);
  assert.equal(kept(hn), 0);
});

test("searching inside one chat does not answer with another chat known by that name", async () => {
  const hn = world();
  await onceNamed(hn, "Pricing for spring");
  const other = chat(hn, { title: "Other" });
  say(hn, other, 2000);
  assert.deepEqual((await h["chat.search"]!(hn.person(DANA), { q: "spring", mode: "keyword", threadId: other })).hits, []);
});

test("words deleted before the server starts do not come back as the kept name", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  const m = insertMessage(hn.ctx, mine, { author: DANA, kind: "text", body: "please draft the severance letter for the new client" });
  say(hn, mine, 2000);
  hn.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", titleFromRequest(m.body), mine);
  hn.db.run("UPDATE chat_message SET deleted_at = 1 WHERE id = ?", m.id);
  await periodic["chat.main_names"].run(hn.ctx);
  assert.equal(kept(hn), 0);
});

test("a job the agent split off the chat is one of its threads, another agent's or another chat's is not", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  const older = chat(hn, { title: "Old question" });
  const job = (title: string, parent: string, agent = INTAKE, people = [DANA], kind: "helper" | "thread" = "helper"): void => {
    const t = insertThread(hn.ctx, { kind, title, starter: DANA, parentThreadId: parent, listed: false });
    for (const p of people) addMember(hn.ctx, t.id, p, p === DANA ? "owner" : "member");
    addAgent(hn.ctx, t.id, { agentId: agent, mode: "lead", addedBy: DANA });
  };
  job("Compare the flights", mine);
  job("Another agent does this", mine, DRAFTER);
  job("Under an older chat", older);
  job("With Maya in it", mine, INTAKE, [DANA, MAYA]);
  // a job asked for in the main chat gets a thread of its own (own-thread.ts)
  job("Draft the offer letter", mine, INTAKE, [DANA], "thread");
  job("A job under an older chat", older, INTAKE, [DANA], "thread");
  const out = await threads(hn);
  assert.deepEqual(titles(out), ["Compare the flights", "Draft the offer letter", "Old question"]);
  assert.equal(out.total, 3);
  assert.deepEqual(contractErrors("threads.list_with_state", "out", out), []);
});

test("a chat no list shows stays out, and so does a job its agent has left", async () => {
  const hn = world();
  const mine = (await main(hn)).threadId as string;
  const hidden = insertThread(hn.ctx, { kind: "chat", title: "Unlisted", starter: DANA, listed: false });
  addMember(hn.ctx, hidden.id, DANA, "owner");
  addAgent(hn.ctx, hidden.id, { agentId: INTAKE, mode: "lead", addedBy: DANA });
  const job = insertThread(hn.ctx, { kind: "helper", title: "Left job", starter: DANA, parentThreadId: mine, listed: false });
  addMember(hn.ctx, job.id, DANA, "owner");
  addAgent(hn.ctx, job.id, { agentId: INTAKE, mode: "lead", addedBy: DANA });
  hn.db.run("UPDATE chat_thread_agent SET deleted_at = 1 WHERE thread = ?", job.id);
  assert.deepEqual(titles(await threads(hn)), []);
});
