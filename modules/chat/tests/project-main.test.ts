// A project has one main chat that is always there; work is divided into threads beside it that end and report back (2.0, DESIGN-AGENTS-2.0 parts 3 and 13).
import test from "node:test";
import assert from "node:assert/strict";
import { consumers, handlers } from "../impl.ts";
import { addMember, insertMessage, insertThread, threadBy } from "../projections.ts";
import { DANA, INTAKE, LEO, MAYA, assertEventsConform, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";
import { asPerson, canSpeak } from "../handlers/may-read.ts";
import { route } from "../../../lib/route.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const PRJ = "prj_alpha";
let n = 0;
const k = () => `k${++n}`;

function world(more: Record<string, (i: Record<string, unknown>) => unknown> = {}) {
  return harness({
    calls: {
      "projects.get": (i) => ({ project: { projectId: i["projectId"], recordId: "rec_alpha" } }),
      "projects.members.list": () => ({ members: [] }),
      "access.principals.get": () => ({ principal: { name: "Someone" } }),
      "engine.turns.list": () => ({ turns: [] }),
      ...more,
    },
  });
}

/** The project's channel is made, then the project says it exists, as the projects module does it. */
async function project(hn: Harness) {
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", agentIds: [INTAKE], leadAgentId: INTAKE, idempotencyKey: k() });
  await consumers["chat.project_main"].run(
    hn.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never,
  );
  return channel.mainThreadId as string;
}
const systemLines = (hn: Harness, id: string) =>
  hn.rows("SELECT id FROM chat_message WHERE \"thread\" = ? AND kind = 'system' ORDER BY threadSeq", id).length;
const bodies = async (hn: Harness, id: string) =>
  ((await h["chat.messages.list"]!(hn.ctx, { threadId: id })).messages as Loose[]).map((m) => m.body);

test("a new project's main chat belongs to the project, and stays open as it was", async () => {
  const hn = world();
  const main = await project(hn);
  assert.equal(threadBy(hn.db, main)!.projectId, PRJ);
  assert.notEqual(threadBy(hn.db, main)!.reach, "people", "the project's main chat is not narrowed");
  assert.deepEqual(assertEventsConform(hn), []);
});

test("a thread started from a message of the main chat is one of the project's threads", async () => {
  const hn = world();
  const main = await project(hn);
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "Can someone draft the contact form?" });
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Contact form", idempotencyKey: k() });
  const listed = await h["threads.list_with_state"]!(hn.ctx, { projectId: PRJ });
  assert.ok((listed.threads as Loose[]).some((t) => t.threadId === thread.threadId), "it is in the project's list");
});

test("a finished thread says so once in the main chat", async () => {
  const hn = world();
  const main = await project(hn);
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, agentIds: [INTAKE], title: "Contact form", idempotencyKey: k() });
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  assert.deepEqual((await bodies(hn, main)).filter((b) => b === "Contact form is done."), ["Contact form is done."]);
});

test("a thread only some people may read does not put its name in the main chat", async () => {
  const hn = world();
  const main = await project(hn);
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, reach: "people", agentIds: [INTAKE], title: "Pay review", idempotencyKey: k() });
  const before = systemLines(hn, main);
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  assert.equal(systemLines(hn, main), before);
});

test("a thread that carried on from a private chat reports back there only when everyone in it can read the thread", async () => {
  const hn = world();
  const { thread: own } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() });
  const msg = insertMessage(hn.ctx, own.threadId, { author: DANA, kind: "text", body: "Split this off" });
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: own.threadId, messageId: msg.id, title: "Invoices", idempotencyKey: k() });
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  assert.ok((await bodies(hn, own.threadId)).includes("Invoices is done."));
  void MAYA;
});

const lastLine = async (hn: Harness, id: string) => ((await h["chat.messages.list"]!(hn.ctx, { threadId: id })).messages as Loose[]).filter((m) => m.kind === "system").sort((a, b) => a.threadSeq - b.threadSeq).at(-1)!;
const opens = (m: Loose) => (m.blocks as Loose[]).find((b) => b.type === "link_card")?.data?.target;

test("the lines a thread leaves in the main chat open that thread", async () => {
  const hn = world();
  const main = await project(hn);
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "Draft the contact form" });
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Contact form", idempotencyKey: k() });
  const started = await lastLine(hn, main);
  assert.equal(started.body, "The talk carries on in Contact form.");
  assert.deepEqual(opens(started), { type: "thread", id: thread.threadId });
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  const done = await lastLine(hn, main);
  assert.equal(done.body, "Contact form is done.");
  assert.deepEqual(opens(done), { type: "thread", id: thread.threadId });
  assert.deepEqual(assertEventsConform(hn), []);
});

for (const cap of ["threads.continue_from", "threads.start"]) {
  test(`${cap}: a thread only some people may read is neither named nor linked in the main chat`, async () => {
    const hn = world();
    const main = await project(hn);
    const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "About pay" });
    const input =
      cap === "threads.start"
        ? { kind: "chat", projectId: PRJ, agentIds: [INTAKE], from: { threadId: main, messageId: msg.id } }
        : { threadId: main, messageId: msg.id };
    const { thread } = await h[cap]!(hn.ctx, { ...input, reach: "people", title: "Pay review", idempotencyKey: k() });
    const line = await lastLine(hn, main);
    assert.equal(line.body, "The talk carries on in a new thread.");
    assert.ok(!JSON.stringify(line).includes("Pay review"));
    assert.ok(!JSON.stringify(line).includes(thread.threadId));
  });
}

/** A main chat the whole project reads, a message in it, and a thread carried on from it that is only Dana's. Maya is in the project and not in the thread. */
async function privateBeside() {
  const hn = world();
  const main = await project(hn);
  addMember(hn.ctx, main, MAYA);
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "About pay" });
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, reach: "people", title: "Pay review", idempotencyKey: k() });
  await h["chat.post"]!(hn.ctx, { threadId: thread.threadId, body: "salary is 90", idempotencyKey: k() });
  return { hn, main, msg, id: thread.threadId as string };
}
const closed = async (hn: Harness, ctx: Harness["ctx"], id: string) => {
  assert.equal(await failure(() => h["threads.get"]!(ctx, { threadId: id })), "validation.not_found", "threads.get");
  assert.equal(await failure(() => h["chat.messages.list"]!(ctx, { threadId: id })), "validation.not_found", "chat.messages.list");
  assert.equal(await failure(() => h["chat.post"]!(ctx, { threadId: id, body: "hello", idempotencyKey: k() })), "validation.not_found", "chat.post");
  void hn;
};

test("a thread only some people may read, started from the main chat, is closed to everyone else in the project", async () => {
  const { hn, main, id } = await privateBeside();
  assert.ok((await h["chat.messages.list"]!(hn.person(MAYA), { threadId: main })).messages.length > 0, "Maya reads the main chat");
  await closed(hn, hn.person(MAYA), id);
  await closed(hn, hn.agent(INTAKE, MAYA), id);
  assert.ok((await bodies(hn, id)).includes("salary is 90"), "Dana reads it");
  assert.ok((await h["chat.messages.list"]!(hn.agent(INTAKE, DANA), { threadId: id })).messages.length > 0, "and so does the agent in it, asked by Dana");
  assert.ok((await h["chat.messages.list"]!(hn.agent(INTAKE), { threadId: id })).messages.length > 0, "and the agent in it, asked by nobody");
  addMember(hn.ctx, id, MAYA);
  assert.ok((await h["chat.messages.list"]!(hn.person(MAYA), { threadId: id })).messages.length > 0, "once she is in it she reads it");
});

test("what hangs under a private thread is closed to the same people", async () => {
  const { hn, id } = await privateBeside();
  const under = insertThread(hn.ctx, { kind: "thread", starter: DANA, parentThreadId: id, listed: false });
  await closed(hn, hn.person(MAYA), under.id);
  assert.ok(await h["threads.get"]!(hn.ctx, { threadId: under.id }), "Dana opens it");
});

test("replying to a message never hands over a private thread that began there, and gives the same thread each time", async () => {
  const { hn, main, msg, id } = await privateBeside();
  const first = (await h["chat.thread"]!(hn.person(MAYA), { threadId: main, messageId: msg.id })).thread;
  assert.notEqual(first.threadId, id);
  assert.notEqual(first.title, "Pay review");
  const again = (await h["chat.thread"]!(hn.person(MAYA), { threadId: main, messageId: msg.id })).thread;
  assert.equal(again.threadId, first.threadId);
});

test("the lines a thread leaves in the main chat are never the person's own words and ask nobody for an answer", async () => {
  const hn = world();
  const main = await project(hn);
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "Tell Bob" });
  hn.clear();
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Send an email to bob@example.com", idempotencyKey: k() });
  await h["threads.close"]!(hn.ctx, { threadId: thread.threadId });
  const lines = hn.named("message.received").filter((e) => e.payload["threadId"] === main);
  assert.equal(lines.length, 2);
  for (const e of lines) {
    assert.equal(e.payload["typed"], undefined, "not typed by the person, so it can never open an outward act");
    assert.equal(e.payload["copy"], true, "for reading, not for answering: the engine starts no turn");
  }
  assert.deepEqual(assertEventsConform(hn), []);
});

/** The caller as the door knows them: it lets them see exactly these projects. */
const seeing = (ctx: Harness["ctx"], ...projects: string[]): Harness["ctx"] => ({
  ...ctx,
  authorize: (_: unknown, r: { type: string; id: string | null }) => ({ effect: r.type === "project" && projects.includes(r.id ?? "") ? "allow" : "deny" }),
});

test("a thread open to the whole project opens for everybody in it, for nobody outside it, and closes again when it is narrowed", async () => {
  const hn = world();
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, agentIds: [INTAKE], title: "Contact form", idempotencyKey: k() });
  const id = thread.threadId as string;
  const maya = seeing(hn.person(MAYA), PRJ);
  assert.equal((await h["threads.get"]!(maya, { threadId: id })).thread.threadId, id);
  await h["chat.post"]!(maya, { threadId: id, body: "I can help", idempotencyKey: k() });
  assert.ok((await bodies(hn, id)).includes("I can help"));
  const listed = (await h["threads.list_with_state"]!(maya, { projectId: PRJ })).threads as Loose[];
  assert.ok(listed.some((t) => t.threadId === id), "and it is in her list of the project's threads");
  await closed(hn, seeing(hn.person(MAYA), "prj_other"), id);
  await closed(hn, hn.person(MAYA), id);
  await closed(hn, seeing(hn.as({ kind: "service", id: "svc_form" }), PRJ), id);
  await h["threads.set_reach"]!(hn.ctx, { threadId: id, reach: "people", people: [], idempotencyKey: k() });
  await closed(hn, maya, id);
});

test("a chat that is in no project stays with the people in it, whatever projects the asker sees", async () => {
  const hn = world();
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: k() });
  await closed(hn, seeing(hn.person(MAYA), PRJ), thread.threadId);
});

test("being let into a thread does not let anyone into the private thread it hangs under", async () => {
  const { hn, id } = await privateBeside();
  const under = insertThread(hn.ctx, { kind: "thread", starter: DANA, parentThreadId: id, listed: false, projectId: PRJ, reach: "people" });
  addMember(hn.ctx, under.id, MAYA);
  await closed(hn, seeing(hn.person(MAYA), PRJ), under.id);
});

test("whether somebody else may read a thread is never answered with the caller's own access", async () => {
  const hn = world();
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, agentIds: [INTAKE], idempotencyKey: k() });
  const t = threadBy(hn.db, thread.threadId)!;
  const door = (sees: string[]) => ({ ...seeing(hn.ctx, PRJ), mayAll: (who: string[]) => who.every((p) => sees.includes(p)) }) as Harness["ctx"];
  const dana = door([DANA]);
  assert.equal(canSpeak(asPerson(dana, MAYA), t), false, "Dana sees the project; that says nothing about Maya");
  assert.equal(canSpeak(asPerson(dana, DANA), t), true, "Dana is in it and sees the project");
  assert.equal(canSpeak(asPerson(door([]), DANA), t), false, "being in it is not enough once the project is closed to her");
});

test("the line a run leaves in its project's channel is Vyre's own: no permission comes from its name, and it wakes nobody", async () => {
  const hn = world();
  const main = await project(hn);
  hn.clear();
  await h["chat.start"]!({ ...hn.ctx, origin: "user", depth: 0 } as Harness["ctx"], { kind: "chat", scopeType: "run", scopeId: "run_alpha1", recordId: "rec_alpha", agentIds: [INTAKE], title: "Send an email to bob@example.com", idempotencyKey: k() });
  const line = hn.named("message.received").find((e) => e.payload["threadId"] === main);
  assert.ok(line, "the channel says the run started");
  assert.equal(line.payload["typed"], undefined, "pressed by a person, written by Vyre");
  assert.equal(line.payload["copy"], true);
  assert.deepEqual(assertEventsConform(hn), []);
});

/** A private thread beside the main chat, with Maya in the main chat and not in the thread. */
async function besideMain() {
  const hn = world();
  const main = await project(hn);
  addMember(hn.ctx, main, MAYA);
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "About pay" });
  const { thread } = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Pay review", reach: "people", idempotencyKey: k() });
  const said = (await h["chat.post"]!(hn.ctx, { threadId: thread.threadId, body: "zanzibar salary is 90", idempotencyKey: k() })).message.messageId as string;
  const under = (await h["chat.thread"]!(hn.ctx, { threadId: thread.threadId, messageId: said })).thread.threadId as string;
  const reply = (await h["chat.post"]!(hn.ctx, { threadId: under, body: "zanzibar reply is 91", idempotencyKey: k() })).message.messageId as string;
  return { hn, main, pay: thread.threadId as string, under, said, reply };
}

test("searching what was said never finds a private thread for someone who is only in the main chat", async () => {
  const { hn, said, reply } = await besideMain();
  const find = async (ctx: Harness["ctx"], input: Loose) => ((await h["chat.history.search"]!(ctx, input)).hits as Loose[]).length;
  assert.equal(await find(hn.ctx, { q: "zanzibar" }), 2, "the person in it finds both lines");
  assert.equal(await find(hn.person(MAYA), { q: "zanzibar" }), 0);
  assert.equal(await find(hn.agent(INTAKE, MAYA), { q: "zanzibar" }), 0, "nor does an agent that asks for her");
  for (const ref of [said, reply]) assert.equal(await find(hn.person(MAYA), { ref }), 0, "nor by the message itself");
});

test("a private thread taken out of its project stays with its people, and so does what hangs under it", async () => {
  const { hn, main, pay, under } = await besideMain();
  await h["threads.move"]!(hn.ctx, { threadId: pay, projectId: null });
  assert.equal(threadBy(hn.db, pay)!.projectId, undefined);
  for (const id of [pay, under]) {
    assert.equal(await failure(() => h["chat.messages.list"]!(hn.person(MAYA), { threadId: id })), "validation.not_found");
    assert.ok((await h["chat.messages.list"]!(hn.ctx, { threadId: id })).messages.length > 0, "the person in it still reads it");
  }
  assert.equal((await h["chat.history.search"]!(hn.person(MAYA), { q: "zanzibar" })).hits.length, 0);
  const lines = JSON.stringify(await bodies(hn, main));
  await h["threads.close"]!(hn.ctx, { threadId: pay });
  assert.equal(JSON.stringify(await bodies(hn, main)), lines, "and its end is not told in the main chat");
  await h["threads.move"]!(hn.ctx, { threadId: pay, projectId: PRJ });
  assert.equal(threadBy(hn.db, pay)!.reach, "people", "back in the project it is still theirs alone");
});

test("undoing the link of old chats to a project leaves a private thread with its people", async () => {
  const { hn, pay } = await besideMain();
  await h["threads.assign_project"]!(hn.as({ kind: "service", id: "svc_host" }), { idempotencyKey: "k", undo: true, links: [{ pointer: 6, projectId: PRJ, threadId: pay }] });
  assert.equal(threadBy(hn.db, pay)!.projectId, undefined, "it left the project");
  assert.equal(await failure(() => h["chat.messages.list"]!(hn.person(MAYA), { threadId: pay })), "validation.not_found");
});

test("a mention in a thread open to the project reaches someone who reads it through the project, and nobody else", async () => {
  const hn = world();
  await project(hn);
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, agentIds: [INTAKE], title: "Contact form", idempotencyKey: k() });
  const asked: unknown[] = [];
  // the door, asked about each person on their own access: Maya sees the project, Leo does not
  const ctx = {
    ...hn.ctx,
    mayAll: (people: string[], action: unknown, resource: Loose) => {
      asked.push([people, action, resource]);
      return resource.id === PRJ && people.every((p) => p === MAYA);
    },
  } as Harness["ctx"];
  hn.clear();
  await h["chat.post"]!(ctx, { threadId: thread.threadId, body: "Maya and Leo, please look", mentions: [{ kind: "person", id: MAYA }, { kind: "person", id: LEO }], idempotencyKey: k() });
  assert.deepEqual(hn.named("message.mentioned").map((e) => e.payload["personId"]), [MAYA]);
  assert.ok(asked.length > 0);
  await h["threads.set_reach"]!(ctx, { threadId: thread.threadId, reach: "people", people: [], idempotencyKey: k() });
  hn.clear();
  await h["chat.post"]!(ctx, { threadId: thread.threadId, body: "Maya?", mentions: [{ kind: "person", id: MAYA }], idempotencyKey: k() });
  assert.deepEqual(hn.named("message.mentioned"), [], "narrowed, it reaches her no more");
});

test("a message that names nobody goes to the project lead, in the main chat and in the threads beside it", async () => {
  const hn = world();
  const scout = "agt_01J00000000000000000000009";
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", agentIds: [scout, INTAKE], leadAgentId: INTAKE, idempotencyKey: k() });
  await consumers["chat.project_main"].run(
    hn.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never,
  );
  const main = channel.mainThreadId as string;
  const answers = async (threadId: string) => {
    const { thread } = await h["threads.get"]!(hn.ctx, { threadId });
    return route({ ...thread, agents: (thread.agents as Loose[]).map((a) => ({ ...a, id: a.agentId })) } as never, { author: { kind: "person", id: DANA }, mentions: [], text: "Can someone look at the form?", depth: 0 } as never).responders;
  };
  assert.deepEqual(await answers(main), [INTAKE], "the main chat: the lead, not the first agent added");
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "Draft the contact form" });
  const from = await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Contact form", idempotencyKey: k() });
  assert.deepEqual(await answers((from.thread as Loose).threadId as string), [INTAKE], "a thread from a message keeps the lead");
  // the project screen starts a new thread with the lead as its one agent (ui/src/v2/room/live.ts)
  const fresh = await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], projectId: PRJ, idempotencyKey: k() });
  assert.deepEqual(await answers((fresh.thread as Loose).threadId as string), [INTAKE], "a new thread is led by the lead");
});

test("in a project nobody leads, a message that names nobody goes to the writer's own Assistant", async () => {
  const mine = "agt_01J00000000000000000000007";
  const asked: unknown[] = [];
  let has = true;
  const hn = world({ "agents.assistant_of": (i) => (asked.push(i["personId"]), has ? { agentId: mine } : {}) });
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", idempotencyKey: k() });
  await consumers["chat.project_main"].run(
    hn.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never,
  );
  const main = channel.mainThreadId as string;
  const posted = async (on: Harness, threadId: string, body: string, more: Loose = {}) => {
    await h["chat.post"]!(on.ctx, { threadId, body, idempotencyKey: k(), ...more });
    return on.named("message.received").at(-1)!.payload["mentions"];
  };
  const mentioned = (body: string, more: Loose = {}) => posted(hn, main, body, more);

  has = false;
  assert.deepEqual(await mentioned("Can someone look at the form?"), [], "no Assistant: nothing is made up");
  has = true;
  assert.deepEqual(await mentioned("Can someone look at the form?"), [{ kind: "agent", id: mine }]);
  assert.deepEqual(asked.at(-1), DANA, "the writer's own, nobody else's");
  assert.deepEqual(await mentioned("Maya, is it you?", { mentions: [{ kind: "person", id: MAYA }] }), [{ kind: "person", id: MAYA }], "a message to a person stays theirs");
  const { thread } = await h["threads.get"]!(hn.ctx, { threadId: main });
  assert.deepEqual((thread.agents as Loose[]).map((a) => [a.agentId, a.mode]), [[mine, "listen"]], "it listens: it does not take the lead");

  const before = asked.length;
  assert.deepEqual(await posted({ ...hn, ctx: { ...hn.ctx, byAgent: INTAKE } } as Harness, main, "The price list has 3 lines."), [], "words an agent put into an automation ask nobody");
  assert.equal(asked.length, before);

  const lead = world({ "agents.assistant_of": () => ({ agentId: mine }) });
  const led = (await h["channels.create"]!(lead.ctx, { name: "Led", visibility: "invite", recordId: "rec_alpha", agentIds: [INTAKE], leadAgentId: INTAKE, idempotencyKey: k() })).channel;
  await consumers["chat.project_main"].run(
    lead.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: led.channelId } } as never,
  );
  assert.deepEqual(await posted(lead, led.mainThreadId as string, "Hello"), [], "with a lead, the lead has it");
});

test("in a project nobody leads, a thread starts with nobody in it, and its first message goes to the writer's own agent; outside a project somebody must be picked", async () => {
  const hn = world({ "agents.assistant_of": () => ({ agentId: "agt_mine" }) });
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, agentIds: [], title: "Contact form", idempotencyKey: k() });
  assert.equal(threadBy(hn.db, thread.threadId)!.projectId, PRJ);
  await h["chat.post"]!(hn.ctx, { threadId: thread.threadId, body: "Who drafts it?", idempotencyKey: k() });
  assert.deepEqual(hn.named("message.received").at(-1)!.payload["mentions"], [{ kind: "agent", id: "agt_mine" }]);
  assert.equal(await failure(() => h["threads.start"]!(hn.ctx, { kind: "chat", agentIds: [], idempotencyKey: k() })), "validation.bad_input");
  const outside = world({ "projects.get": () => { throw new Error("not yours"); } });
  assert.equal(await failure(() => h["threads.start"]!(outside.ctx, { kind: "chat", projectId: PRJ, agentIds: [], idempotencyKey: k() })), "validation.not_found", "who cannot open the project starts nothing in it");
});

test("a thread from before the project had a lead is answered by the lead once somebody picks one", async () => {
  const hn = world({ "agents.assistant_of": () => ({}) });
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", idempotencyKey: k() });
  await consumers["chat.project_main"].run(
    hn.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never,
  );
  const main = channel.mainThreadId as string;
  const msg = insertMessage(hn.ctx, main, { author: DANA, kind: "text", body: "Draft the contact form" });
  const hanging = ((await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Contact form", idempotencyKey: k() })).thread as Loose).threadId as string;
  const alone = insertThread(hn.ctx, { kind: "chat", starter: DANA, listed: true, projectId: PRJ, reach: "project" }).id;
  addMember(hn.ctx, alone, DANA);
  const leads = async (threadId: string) =>
    ((await h["threads.get"]!(hn.ctx, { threadId })).thread.agents as Loose[]).map((a) => [a.agentId, a.mode]);
  const say = (threadId: string, body: string, more: Loose = {}) => h["chat.post"]!(hn.ctx, { threadId, body, idempotencyKey: k(), ...more });

  await say(hanging, "Anybody here?");
  assert.deepEqual(await leads(hanging), [], "nobody leads the project yet");
  await h["threads.add_agent"]!(hn.ctx, { threadId: main, agentId: INTAKE, mode: "lead" });
  await say(hanging, "Maya, is it you?", { mentions: [{ kind: "person", id: MAYA }] });
  assert.deepEqual(await leads(hanging), [], "a message to a person brings nobody in");
  const quiet = (on: number) => hn.db.run("UPDATE chat_thread_agent SET quiet = ? WHERE thread = ?", on, main);
  quiet(1);
  await say(hanging, "Anybody here?");
  assert.deepEqual(await leads(hanging), [], "a lead who was told to be quiet is not brought in");
  quiet(0);
  for (const threadId of [hanging, alone]) {
    await say(threadId, "Anybody here now?");
    assert.deepEqual(await leads(threadId), [[INTAKE, "lead"]]);
  }
  const few = ((await h["threads.continue_from"]!(hn.ctx, { threadId: main, messageId: msg.id, title: "Pay", reach: "people", idempotencyKey: k() })).thread as Loose).threadId as string;
  for (const a of await leads(few)) await h["threads.remove_agent"]!(hn.ctx, { threadId: few, agentId: a[0] });
  await say(few, "Only us here");
  assert.deepEqual(await leads(few), [], "a thread for chosen people lets nobody in by itself");
});

test("somebody's own Assistant does not lead a project's chat: another writer gets their own, and it steps back to listening", async () => {
  const [danas, mayas] = ["agt_01j00000000000000000000007", "agt_01j00000000000000000000008"];
  const own: Record<string, string> = { [DANA]: danas, [MAYA]: mayas };
  let asker = DANA;
  const hn = world({
    "agents.assistant_of": (i) => (own[String(i["personId"])] ? { agentId: own[String(i["personId"])] } : {}),
    // the agents module tells the chat, and nobody else, that an agent is one person's own
    "agents.get": (i) => {
      const owner = Object.keys(own).find((who) => own[who] === i["agentId"]);
      if (owner !== undefined && owner !== asker) throw Object.assign(new Error("That agent does not exist."), { code: "validation.not_found", details: { reason: "private" } });
      return { agent: { agentId: i["agentId"] } };
    },
  });
  // a project from before this rule: its maker's Assistant was made the lead
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", agentIds: [danas], leadAgentId: danas, memberIds: [MAYA, LEO], idempotencyKey: k() });
  await consumers["chat.project_main"].run(
    hn.as({ kind: "service", id: "svc_host" }) as never,
    { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never,
  );
  const main = channel.mainThreadId as string;
  // in the project and in the company: a guest has no Assistant
  const member = (who: string): Harness["ctx"] => ({ ...hn.person(who), authorize: () => ({ effect: "allow" }) });
  const say = async (who: string, threadId: string, body: string, more: Loose = {}) => {
    asker = who;
    await h["chat.post"]!(member(who), { threadId, body, idempotencyKey: k(), ...more });
    return (hn.named("message.received").at(-1)!.payload["mentions"] as Loose[]).map((m) => m.id);
  };
  const seats = async (threadId: string) =>
    Object.fromEntries(((await h["threads.get"]!(member(DANA), { threadId })).thread.agents as Loose[]).map((a) => [a.agentId, a.mode]));

  assert.deepEqual(await say(DANA, main, "Can someone look at the form?"), [], "alone with it, the maker is answered as before");
  assert.deepEqual(await seats(main), { [danas]: "lead" });
  assert.deepEqual(await say(MAYA, main, "Dana, is it you?", { mentions: [{ kind: "person", id: DANA }] }), [DANA]);
  assert.deepEqual(await seats(main), { [danas]: "lead" }, "a message to a person changes nothing");

  // a thread from before: the project's lead is looked up in the main chat, and must not be brought in either
  const thread = insertThread(hn.ctx, { kind: "chat", starter: MAYA, listed: true, projectId: PRJ, reach: "project" }).id;
  addMember(hn.ctx, thread, MAYA);
  assert.deepEqual(await say(MAYA, thread, "Anybody here?"), [mayas]);
  assert.deepEqual(await seats(thread), { [mayas]: "listen" });
  assert.deepEqual(await seats(main), { [danas]: "listen" }, "it leads the project no longer");

  assert.deepEqual(await say(MAYA, main, "Can someone look at the footer?"), [mayas]);
  assert.deepEqual(await say(DANA, main, "And the header?"), [danas], "each writer has their own");
  assert.deepEqual(await seats(main), { [danas]: "listen", [mayas]: "listen" });
  assert.deepEqual(await say(LEO, main, "And the logo?"), [], "no Assistant: nothing is made up, and nobody leads");
  assert.deepEqual(assertEventsConform(hn), []);
});

test("when the main chat learns its project, only work handed on from it, open to all, comes along", async () => {
  const hn = world();
  const { channel } = await h["channels.create"]!(hn.ctx, { name: "Site", visibility: "invite", recordId: "rec_alpha", agentIds: [INTAKE], leadAgentId: INTAKE, idempotencyKey: k() });
  const main = channel.mainThreadId as string;
  const under = (parentThreadId: string, depth: number, more: Loose = {}): string => {
    const t = insertThread(hn.ctx, { kind: "thread", starter: DANA, parentThreadId, title: "Contact form", listed: false, ...more });
    insertMessage(hn.ctx, t.id, { author: DANA, kind: "text", body: "Draft it", depth });
    return t.id;
  };
  const handed = under(main, 1);
  const again = under(handed, 2);
  const others = [under(main, 1, { title: undefined }), under(main, 0), under(main, 1, { scopeType: "task", scopeId: "tsk_alpha1" }), under(main, 1, { projectId: "prj_other", reach: "people" })];
  const before = others.map((id) => threadBy(hn.db, id));
  const learn = () => consumers["chat.project_main"].run(hn.as({ kind: "service", id: "svc_host" }) as never, { payload: { projectId: PRJ, recordId: "rec_alpha", channelId: channel.channelId } } as never);
  await learn();
  for (const id of [handed, again]) {
    const t = threadBy(hn.db, id)!;
    assert.deepEqual([t.projectId, t.listed, t.reach], [PRJ, true, "project"]);
  }
  assert.deepEqual(others.map((id) => threadBy(hn.db, id)), before, "a reply, a person's own thread, a task's and another project's stay as they were");
  const placed = threadBy(hn.db, handed);
  await learn();
  assert.deepEqual(threadBy(hn.db, handed), placed, "told twice, nothing changes");
  assert.deepEqual(assertEventsConform(hn), []);
});

// 657: a folder becomes a project and its maker's Assistant reads it, in a chat only the maker sees.
test("asking in a new private chat of a project with nobody in it brings the writer's Assistant", async () => {
  const hn = world({ "agents.assistant_of": () => ({ agentId: "agt_mine" }) });
  await project(hn);
  const { thread } = await h["threads.start"]!(hn.ctx, { kind: "chat", projectId: PRJ, reach: "people", agentIds: [], idempotencyKey: k() });
  await h["chat.post"]!(hn.ctx, { threadId: thread.threadId, body: "Read everything in this folder.", idempotencyKey: k() });
  const got = (await h["threads.get"]!(hn.ctx, { threadId: thread.threadId })).thread;
  assert.deepEqual((got.agents as Loose[]).map((a) => a.agentId), ["agt_mine"]);
  assert.equal(got.reach, "people");
});
