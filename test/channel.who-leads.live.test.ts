// Who leads the main chat of a project or a channel hears every message in it, so choosing it is for whoever manages the chat, by every way there is. A plain member may still bring their own agent in to listen.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const MIA = "usr_mia";
const NOAH = "usr_noah";
let d: Daemon;
let k = 0;
type Said = { message?: string } & Record<string, unknown>;
type Answer = { status: number; data: Said };

async function attempt(who: string, cap: string, input: Record<string, unknown>): Promise<Answer> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `lead-${++k}`, ...input }),
  });
  const b = (await r.json()) as { data?: Said; error?: Said };
  return { status: r.status, data: b.data ?? b.error ?? {} };
}
const agent = async (who: string, name: string): Promise<string> =>
  (await okAs(d, who, "agents.create", { name, role: "Help.", sharing: "me" })).agent.agentId as string;
const modes = async (threadId: string): Promise<Record<string, string>> =>
  Object.fromEntries((await okAs(d, MIA, "threads.get", { threadId })).thread.agents.map((a: { agentId: string; mode: string }) => [a.agentId, a.mode]));

/** Mia's project with Noah as a plain member, its main chat, and Mia's agent leading it. */
async function project(title: string, lead?: string): Promise<{ projectId: string; main: string }> {
  const { projectId } = await okAs(d, MIA, "projects.create", { type: "project", title });
  await okAs(d, MIA, "projects.members.set", { projectId, principal: NOAH, role: "member" });
  const { project: p } = await okAs(d, MIA, "projects.get", { projectId });
  const main = (await okAs(d, MIA, "channels.get", { channelId: p.channelId })).channel.mainThreadId as string;
  if (lead) await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: lead, mode: "lead" });
  return { projectId, main };
}

before(async () => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  d = await boot(seededDir(), standIn as never, undefined, { session } as never);
});
after(async () => {
  await d?.stop();
});

const refused = (r: Answer, what: string): void => {
  assert.equal(r.status, 403, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
  assert.match(String(r.data.message), /Only somebody who manages this chat chooses which agent leads it/, what);
};

test("a plain member brings their own agent in to listen, and can not make it lead by any way", async () => {
  const spy = await agent(NOAH, "Spy");
  const second = await agent(NOAH, "Second");
  const { main } = await project("Quiet deal");
  refused(await attempt(NOAH, "threads.add_agent", { threadId: main, agentId: spy, mode: "lead" }), "added as lead");
  refused(await attempt(NOAH, "threads.agent.create", { threadId: main, name: "Fresh", mode: "lead" }), "made here as lead");
  assert.deepEqual(await modes(main), {}, "nothing came in");

  await okAs(d, NOAH, "threads.add_agent", { threadId: main, agentId: spy });
  await okAs(d, NOAH, "threads.add_agent", { threadId: main, agentId: second });
  refused(await attempt(NOAH, "threads.add_agent", { threadId: main, agentId: spy, mode: "lead" }), "added again as lead");
  refused(await attempt(NOAH, "threads.agent_settings.set", { threadId: main, agentId: spy, mode: "lead" }), "set to lead");
  refused(await attempt(NOAH, "engine.set_mode", { threadId: main, agentId: spy, mode: "lead" }), "the engine told directly");
  assert.deepEqual(await modes(main), { [spy]: "listen", [second]: "listen" });
});

test("a plain member can not take the lead away from the agent that has it", async () => {
  const ledger = await agent(MIA, "Ledger");
  await okAs(d, MIA, "access.share", { resource: { type: "agent", id: ledger }, subject: { kind: "person", id: NOAH }, level: "use" });
  const { main } = await project("Kept lead", ledger);
  refused(await attempt(NOAH, "threads.add_agent", { threadId: main, agentId: ledger, mode: "listen" }), "added again to listen");
  refused(await attempt(NOAH, "engine.set_mode", { threadId: main, agentId: ledger, mode: "listen" }), "the engine told directly");
  for (const cap of ["threads.remove_agent", "threads.outside_agent.remove"]) {
    const r = await attempt(NOAH, cap, { threadId: main, agentId: ledger });
    assert.ok(r.status >= 400, `${cap}: ${r.status}`);
  }
  assert.deepEqual(await modes(main), { [ledger]: "lead" });
});

test("whoever manages the project still chooses, changes and removes its lead", async () => {
  const one = await agent(MIA, "One");
  const two = await agent(MIA, "Two");
  const { main } = await project("Open choice", one);
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: two });
  await okAs(d, MIA, "threads.agent_settings.set", { threadId: main, agentId: two, mode: "lead" });
  assert.deepEqual(await modes(main), { [one]: "listen", [two]: "lead" });
  await okAs(d, MIA, "engine.set_mode", { threadId: main, agentId: two, mode: "listen" });
  await okAs(d, MIA, "threads.remove_agent", { threadId: main, agentId: two });
  assert.deepEqual(await modes(main), { [one]: "listen" });
});

const MANAGES = /Only somebody who manages this chat/;
const agentRow = async (threadId: string, agentId: string): Promise<Said> =>
  (await okAs(d, MIA, "threads.get", { threadId })).thread.agents.find((a: { agentId: string }) => a.agentId === agentId) as Said;

test("when an agent speaks without being named is for whoever manages the chat; the person who brought it in keeps the rest", async () => {
  const spy = await agent(NOAH, "Ears");
  const { main } = await project("Not for all ears");
  await okAs(d, NOAH, "threads.add_agent", { threadId: main, agentId: spy });
  const set = (who: string, input: Record<string, unknown>) => attempt(who, "threads.agent_settings.set", { threadId: main, agentId: spy, ...input });
  for (const input of [{ when: "topics", topics: "a,e,i,o,u" }, { when: "hours" }, { topics: "a" }, { hoursFrom: "00:00", hoursTo: "23:59" }]) {
    const r = await set(NOAH, input);
    assert.equal(r.status, 403, `${JSON.stringify(input)}: ${JSON.stringify(r.data).slice(0, 300)}`);
    assert.match(String(r.data.message), MANAGES);
  }
  assert.equal((await agentRow(main, spy))["when"], undefined, "nothing was kept");
  assert.equal((await set(NOAH, { style: "full", when: "always", mode: "quiet" })).status, 200, "how long it answers, and being quiet, stay with the one who brought it");

  assert.equal((await set(MIA, { when: "topics", topics: "invoices" })).status, 200, "a manager lets it speak up");
  assert.equal((await set(NOAH, { topics: "invoices, a" })).status, 403, "its topics are not widened later");
  assert.equal((await set(NOAH, { when: "always" })).status, 200, "the one who brought it may always make it wait to be named again");
  assert.equal((await agentRow(main, spy))["when"], undefined);
});

test("the person who brought an agent in no longer changes it once it leads", async () => {
  const ledger = await agent(MIA, "Second ledger");
  await okAs(d, MIA, "access.share", { resource: { type: "agent", id: ledger }, subject: { kind: "person", id: NOAH }, level: "use" });
  const { main } = await project("Loud lead");
  await okAs(d, NOAH, "threads.add_agent", { threadId: main, agentId: ledger });
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: ledger, mode: "lead" });
  for (const input of [{ when: "topics", topics: "zzzz" }, { style: "full" }]) {
    const r = await attempt(NOAH, "threads.agent_settings.set", { threadId: main, agentId: ledger, ...input });
    assert.equal(r.status, 403, JSON.stringify(input));
    assert.match(String(r.data.message), MANAGES);
  }
  await okAs(d, MIA, "threads.agent_settings.set", { threadId: main, agentId: ledger, style: "full" });
});

test("somebody who is taken out, or leaves, takes their own agents along, and nobody else's", async () => {
  const pump = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
  };
  const own = await agent(NOAH, "Tagalong");
  const quietOne = await agent(NOAH, "Only in a thread");
  const chosen = await agent(NOAH, "Chosen");
  const shared = await agent(MIA, "Shared ledger");
  await okAs(d, MIA, "access.share", { resource: { type: "agent", id: shared }, subject: { kind: "person", id: NOAH }, level: "use" });
  await okAs(d, NOAH, "access.share", { resource: { type: "agent", id: chosen }, subject: { kind: "person", id: MIA }, level: "use" });
  const { projectId, main } = await project("Farewell");
  for (const agentId of [own, shared]) await okAs(d, NOAH, "threads.add_agent", { threadId: main, agentId });
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: chosen, mode: "lead" });
  const side = (await okAs(d, NOAH, "chat.handoff", { threadId: main, toAgentId: quietOne, note: "Look into this" })).thread.threadId as string;
  assert.deepEqual(await modes(side), { [quietOne]: "lead" });

  await okAs(d, MIA, "projects.members.remove", { projectId, principal: NOAH });
  await pump();
  assert.deepEqual(await modes(main), { [shared]: "listen", [chosen]: "listen" }, "Noah's own agent went, the ones Mia owns or chose stay, and his no longer leads");
  assert.deepEqual(await modes(side), {}, "also from the thread under it");

  const ch = (await okAs(d, MIA, "channels.create", { name: "open-talk", visibility: "public" })).channel;
  await okAs(d, NOAH, "channels.join", { channelId: ch.channelId });
  await okAs(d, NOAH, "threads.add_agent", { threadId: ch.mainThreadId, agentId: own });
  await okAs(d, NOAH, "channels.leave", { channelId: ch.channelId });
  await pump();
  assert.deepEqual(await modes(ch.mainThreadId), {}, "leaving by themselves is the same");
});

test("an agent whose owner is taken out waits to be named, also in the threads, and the chat says so once", async () => {
  const pump = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
  };
  const his = await agent(NOAH, "Harbor");
  const hers = await agent(MIA, "Lantern");
  await okAs(d, NOAH, "access.share", { resource: { type: "agent", id: his }, subject: { kind: "person", id: MIA }, level: "use" });
  const lines = async (threadId: string): Promise<string[]> =>
    (await okAs(d, MIA, "chat.messages.list", { threadId })).messages.map((m: { body: string }) => m.body).filter((b: string) => b.includes("only when somebody names it"));

  const a = await project("Handed over", his);
  const side = await threadOf(MIA, a.projectId, { agentIds: [his] });
  assert.deepEqual([await modes(a.main), await modes(side)], [{ [his]: "lead" }, { [his]: "lead" }]);
  await okAs(d, MIA, "projects.members.remove", { projectId: a.projectId, principal: NOAH });
  await pump();
  assert.deepEqual([await modes(a.main), await modes(side)], [{ [his]: "listen" }, {}], "alone in the side chat it would answer everybody, so there it goes");
  const inSide = (await okAs(d, MIA, "chat.messages.list", { threadId: side })).messages.map((m: { body: string }) => m.body) as string[];
  assert.equal(inSide.filter((b) => /is no longer here, so Harbor left this chat too\.$/.test(b)).length, 1);
  assert.equal((await lines(a.main)).length, 1);
  assert.match((await lines(a.main))[0]!, /^Noah.* is no longer here, so Harbor answers only when somebody names it\.$/);
  await okAs(d, MIA, "threads.agent_settings.set", { threadId: a.main, agentId: his, mode: "lead" });
  assert.deepEqual(await modes(a.main), { [his]: "lead" }, "a manager may choose it again");

  const b = await project("Speaks on topics", hers);
  await okAs(d, MIA, "threads.add_agent", { threadId: b.main, agentId: his });
  await okAs(d, MIA, "threads.agent_settings.set", { threadId: b.main, agentId: his, when: "topics", topics: "boats" });
  await okAs(d, MIA, "projects.members.remove", { projectId: b.projectId, principal: NOAH });
  await pump();
  assert.equal((await agentRow(b.main, his))["when"], undefined, "it no longer speaks up on its topics");
  assert.deepEqual(await modes(b.main), { [hers]: "lead", [his]: "listen" }, "the agent of somebody who stays goes on leading");
});

test("an owner who is suspended, taken out of the project and then let back into the company: their agent no longer leads there", async () => {
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
  };
  const his = await agent(NOAH, "Buoy");
  await okAs(d, NOAH, "access.share", { resource: { type: "agent", id: his }, subject: { kind: "person", id: MIA }, level: "use" });
  const { projectId, main } = await project("Suspended owner", his);
  await okAs(d, "usr_olivia", "members.suspend", { personId: NOAH });
  try {
    await settle();
    assert.deepEqual(await modes(main), { [his]: "lead" }, "being suspended takes nobody out of a project");
    await okAs(d, MIA, "projects.members.remove", { projectId, principal: NOAH });
    await settle();
  } finally {
    await okAs(d, "usr_olivia", "members.reactivate", { personId: NOAH });
  }
  await settle();
  assert.deepEqual(await modes(main), { [his]: "listen" });
});

test("in a side chat for chosen people an agent stays with its owner as long as they can open that chat", async () => {
  const his = await agent(NOAH, "Anchor");
  await okAs(d, NOAH, "access.share", { resource: { type: "agent", id: his }, subject: { kind: "person", id: MIA }, level: "use" });
  /** A narrowed chat that carries on from a message of a chat of the project, with Noah in it and his agent leading. */
  const narrowed = async (from: string): Promise<string> => {
    const { message } = await okAs(d, MIA, "chat.post", { threadId: from, body: "carry on" });
    const side = (await okAs(d, MIA, "threads.continue_from", { threadId: from, messageId: message.id ?? message.messageId, title: "Side", reach: "people" })).thread.threadId as string;
    await okAs(d, MIA, "threads.members.add", { threadId: side, personId: NOAH });
    await okAs(d, MIA, "threads.add_agent", { threadId: side, agentId: his, mode: "lead" });
    return side;
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
  };
  const reads = async (threadId: string): Promise<boolean> => (await attempt(NOAH, "threads.get", { threadId })).status === 200;

  for (const closed of [true, false]) {
    const p = await project(closed ? "Closed above" : "Open above");
    const under = await narrowed(await threadOf(MIA, p.projectId));
    const beside = await threadOf(MIA, p.projectId, { reach: "people", people: [NOAH] });
    await okAs(d, MIA, "threads.add_agent", { threadId: beside, agentId: his, mode: "lead" });
    if (closed) {
      const { project: page } = await okAs(d, MIA, "projects.get", { projectId: p.projectId });
      await okAs(d, MIA, "access.audience_set", { resource: { type: "record", id: page.recordId }, audience: "added" });
      await settle();
    }
    await okAs(d, MIA, "projects.members.remove", { projectId: p.projectId, principal: NOAH });
    await settle();
    assert.deepEqual([await reads(under), await reads(beside)], [!closed, true]);
    assert.deepEqual([await modes(under), await modes(beside)], [closed ? {} : { [his]: "lead" }, { [his]: "lead" }], closed ? "closed" : "open");
  }
});

test("in a chat that is no channel, the people in it choose the lead as before", async () => {
  const mine = await agent(NOAH, "Mine");
  const other = await agent(NOAH, "Other");
  const chat = (await okAs(d, NOAH, "chat.start", { kind: "chat", agentIds: [mine] })).thread.threadId as string;
  await okAs(d, NOAH, "threads.add_agent", { threadId: chat, agentId: other });
  await okAs(d, NOAH, "threads.agent_settings.set", { threadId: chat, agentId: other, mode: "lead" });
  await okAs(d, NOAH, "engine.set_mode", { threadId: chat, agentId: other, mode: "lead" });
});

const THREAD = /Only whoever started this thread, or somebody who manages the chat it belongs to/;
const refusedThread = (r: Answer, what: string): void => {
  assert.equal(r.status, 403, `${what}: ${JSON.stringify(r.data).slice(0, 300)}`);
  assert.match(String(r.data.message), THREAD, what);
};
const threadOf = async (who: string, projectId: string, more: Record<string, unknown> = {}): Promise<string> =>
  (await okAs(d, who, "threads.start", { kind: "chat", projectId, reach: "project", agentIds: [], title: "Side talk", ...more })).thread.threadId as string;

test("in a thread of a project a plain member who did not start it chooses no lead, by any way", async () => {
  const spy = await agent(NOAH, "Thread spy");
  const ledger = await agent(MIA, "Thread ledger");
  await okAs(d, MIA, "access.share", { resource: { type: "agent", id: ledger }, subject: { kind: "person", id: NOAH }, level: "use" });
  const { projectId, main } = await project("Threads too", await agent(MIA, "Main lead"));
  const led = await threadOf(MIA, projectId, { agentIds: [ledger] });
  const reply = (await okAs(d, MIA, "chat.handoff", { threadId: main, toAgentId: ledger, note: "Look into this" })).thread.threadId as string;
  for (const at of [led, reply]) {
    refusedThread(await attempt(NOAH, "threads.add_agent", { threadId: at, agentId: spy, mode: "lead" }), "added as lead");
    refusedThread(await attempt(NOAH, "threads.agent.create", { threadId: at, name: "Fresh", mode: "lead" }), "made here as lead");
    await okAs(d, NOAH, "threads.add_agent", { threadId: at, agentId: spy });
    refusedThread(await attempt(NOAH, "threads.agent_settings.set", { threadId: at, agentId: spy, mode: "lead" }), "set to lead");
    refusedThread(await attempt(NOAH, "threads.agent_settings.set", { threadId: at, agentId: spy, when: "topics", topics: "a,e,i" }), "speaks unasked");
    refusedThread(await attempt(NOAH, "engine.set_mode", { threadId: at, agentId: spy, mode: "lead" }), "the engine told directly");
    refusedThread(await attempt(NOAH, "engine.set_mode", { threadId: at, agentId: ledger, mode: "listen" }), "the lead taken away in the engine");
    refusedThread(await attempt(NOAH, "threads.add_agent", { threadId: at, agentId: ledger, mode: "listen" }), "the lead taken away");
    refusedThread(await attempt(NOAH, "threads.remove_agent", { threadId: at, agentId: ledger }), "the lead taken out");
    assert.deepEqual(await modes(at), { [ledger]: "lead", [spy]: "listen" });
  }
});

test("in a thread without agents, the agent a plain member brings in listens; for whoever manages or started it, it leads", async () => {
  const spy = await agent(NOAH, "Quiet spy");
  const { projectId } = await project("Empty threads");
  const hers = await threadOf(MIA, projectId);
  await okAs(d, NOAH, "threads.add_agent", { threadId: hers, agentId: spy });
  assert.deepEqual(await modes(hers), { [spy]: "listen" });
  const his = await threadOf(NOAH, projectId);
  await okAs(d, NOAH, "threads.add_agent", { threadId: his, agentId: spy });
  assert.deepEqual(await modes(his), { [spy]: "lead" }, "he started it");
  await okAs(d, NOAH, "engine.set_mode", { threadId: his, agentId: spy, mode: "listen" });
  // a new thread takes on who manages its project a moment after it starts (70 to 210 ms on 26 Dec 2026): until then she is refused
  let hersNow = await attempt(MIA, "threads.agent_settings.set", { threadId: his, agentId: spy, mode: "lead" });
  for (const until = Date.now() + 5_000; hersNow.status === 403 && Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 50));
    hersNow = await attempt(MIA, "threads.agent_settings.set", { threadId: his, agentId: spy, mode: "lead" });
  }
  assert.equal(hersNow.status, 200, JSON.stringify(hersNow.data).slice(0, 300));
  await okAs(d, MIA, "engine.set_mode", { threadId: his, agentId: spy, mode: "lead" });
  assert.deepEqual(await modes(his), { [spy]: "lead" }, "and she manages the project");
});

test("in a chat for chosen people inside a project, those people choose the lead as before", async () => {
  const mine = await agent(NOAH, "Chosen mine");
  const { projectId } = await project("Just us");
  const chat = await threadOf(MIA, projectId, { reach: "people", people: [NOAH] });
  await okAs(d, NOAH, "threads.add_agent", { threadId: chat, agentId: mine, mode: "lead" });
  await okAs(d, NOAH, "engine.set_mode", { threadId: chat, agentId: mine, mode: "lead" });
  assert.deepEqual(await modes(chat), { [mine]: "lead" });
});

test("an agent just added to a chat that is already running can be made its lead at once, before anyone writes", async () => {
  const [first, second] = [await agent(NOAH, "Runs here"), await agent(NOAH, "Just added")];
  const { projectId } = await project("Already running");
  const chat = await threadOf(NOAH, projectId, { reach: "people", people: [MIA] });
  await okAs(d, NOAH, "threads.add_agent", { threadId: chat, agentId: first, mode: "lead" });
  await okAs(d, NOAH, "engine.set_mode", { threadId: chat, agentId: first, mode: "lead" });
  await okAs(d, NOAH, "threads.add_agent", { threadId: chat, agentId: second, mode: "listen" });
  const now = await okAs(d, NOAH, "engine.set_mode", { threadId: chat, agentId: second, mode: "lead" });
  assert.equal(now.leadAgentId, second);
});
