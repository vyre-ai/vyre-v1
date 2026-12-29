// Work one agent hands to another in a project, on a real server: the handover goes through, the new thread is the project's, and exactly the people of the thread it came from can open and find it.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const MIA = "usr_mia";
const NOAH = "usr_noah";
const SANA = "usr_sana";
const OUTSIDER = "usr_adam";
let d: Daemon;
let k = 0;

async function status(who: string, cap: string, input: Record<string, unknown>): Promise<number> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `handed-${++k}`, ...input }),
  });
  await r.arrayBuffer();
  return r.status;
}
const pump = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
};
const listed = async (who: string, projectId: string): Promise<string[]> =>
  (await okAs(d, who, "threads.list_with_state", { projectId, state: "all" })).threads.map((t: { threadId: string }) => t.threadId);
const found = async (who: string, q: string): Promise<boolean> =>
  (await Promise.all(["chat.search", "search.query"].map((cap) => okAs(d, who, cap, { q })))).some((r) => (r.hits as unknown[]).length > 0);
const agent = async (name: string): Promise<string> =>
  (await okAs(d, MIA, "agents.create", { name, role: "Help.", sharing: "me" })).agent.agentId as string;
/** The agent `from` hands work on, in a turn Mia asked for. */
const handOn = async (from: string, threadId: string, toAgentId: string, note: string): Promise<string> =>
  (await okAs(d, `${from}+${MIA}`, "chat.handoff", { threadId, toAgentId, note })).thread.threadId as string;

async function project(title: string): Promise<{ projectId: string; channelId: string; main: string }> {
  const { projectId } = await okAs(d, MIA, "projects.create", { type: "project", title });
  for (const principal of [NOAH, SANA]) await okAs(d, MIA, "projects.members.set", { projectId, principal, role: "member" });
  const { project: p } = await okAs(d, MIA, "projects.get", { projectId });
  return { projectId, channelId: p.channelId as string, main: (await okAs(d, MIA, "channels.get", { channelId: p.channelId })).channel.mainThreadId as string };
}

before(async () => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    if (id.startsWith("agt_")) {
      const [agentId, person] = id.split("+");
      return { space: "spc_core", principal: { kind: "agent", id: agentId }, actingFor: person, device: "mac" };
    }
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  d = await boot(seededDir(), standIn as never, undefined, { session } as never);
});
after(async () => {
  await d?.stop();
});

test("work handed on from a project's main chat is a thread the project's people see, open and find", async () => {
  const { projectId, main } = await project("Open work");
  const lead = await agent("Bookkeeper");
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: lead, mode: "lead" });
  const handed = await handOn(lead, main, await agent("Pixel"), "zebraquilt drawing");
  await pump();
  for (const who of [MIA, NOAH, SANA]) {
    assert.ok((await listed(who, projectId)).includes(handed), `${who} sees it in the project`);
    assert.equal(await status(who, "threads.get", { threadId: handed }), 200, `${who} opens it`);
  }
  assert.ok(await found(NOAH, "zebraquilt"), "a member finds it");
  assert.notEqual(await status(OUTSIDER, "threads.get", { threadId: handed }), 200, "somebody outside the project does not open it");
  assert.equal(await found(OUTSIDER, "zebraquilt"), false, "nor finds it");
});

test("somebody on the project who left its main chat does not get the work handed on from it", async () => {
  const { projectId, channelId, main } = await project("Left the chat");
  const lead = await agent("Archivist");
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: lead, mode: "lead" });
  await okAs(d, SANA, "channels.leave", { channelId });
  await pump();
  const handed = await handOn(lead, main, await agent("Drawer"), "wolfcopper plan");
  await pump();
  assert.ok((await listed(NOAH, projectId)).includes(handed), "somebody in the chat sees it");
  assert.equal((await listed(SANA, projectId)).includes(handed), false, "she does not");
  assert.notEqual(await status(SANA, "threads.get", { threadId: handed }), 200, "nor opens it");
  assert.equal(await found(SANA, "wolfcopper"), false, "nor finds it");
});

test("work handed on from a thread for some people stays with them, also when it is handed on again", async () => {
  const { projectId } = await project("Quiet work");
  const [ledger, counter] = [await agent("Ledger"), await agent("Counter")];
  const start = { kind: "chat", projectId, reach: "people", people: [NOAH], agentIds: [ledger], title: "Just us" };
  const few = (await okAs(d, MIA, "threads.start", start)).thread.threadId as string;
  const once = await handOn(ledger, few, counter, "yakmarble salaries");
  const twice = await handOn(counter, once, await agent("Checker"), "yakmarble again");
  await pump();
  for (const handed of [once, twice]) {
    for (const who of [MIA, NOAH]) {
      assert.ok((await listed(who, projectId)).includes(handed), `${who} sees it`);
      assert.equal(await status(who, "threads.get", { threadId: handed }), 200, `${who} opens it`);
    }
    assert.equal((await listed(SANA, projectId)).includes(handed), false, "another member does not see it");
    assert.notEqual(await status(SANA, "threads.get", { threadId: handed }), 200, "nor opens it");
  }
  assert.ok(await found(NOAH, "yakmarble"), "one of them finds it");
  assert.equal(await found(SANA, "yakmarble"), false, "another member does not find it");
});

test("work handed on the moment a project is made is the project's too, once its main chat knows its project", async () => {
  const [lead, to] = [await agent("Early"), await agent("Bird")];
  // on a busy machine the main chat may know its project before the work is handed on: then a new project is made
  const early = async (left: number): Promise<{ projectId: string; handed: string; again: string; reply: string }> => {
    const { projectId, channelId } = await okAs(d, MIA, "projects.create", { type: "project", title: "Quick start" });
    const main = (await okAs(d, MIA, "channels.get", { channelId })).channel.mainThreadId as string;
    await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: lead, mode: "lead" });
    const handed = await handOn(lead, main, to, "foxlantern sketch");
    const again = await handOn(to, handed, lead, "foxlantern colours");
    // asked for here too: once the chat knows its project, a reply is a thread of the project
    const said = (await okAs(d, MIA, "chat.post", { threadId: main, body: "A plain word" })).message.messageId;
    const reply = (await okAs(d, MIA, "chat.thread", { threadId: main, messageId: said })).thread.threadId as string;
    if ((await okAs(d, MIA, "threads.get", { threadId: main })).thread.projectId === undefined) return { projectId, handed, again, reply };
    assert.ok(left > 0, "the main chat knew its project each time, so this test shows nothing");
    return early(left - 1);
  };
  const { projectId, handed, again, reply } = await early(10);
  await okAs(d, MIA, "projects.members.set", { projectId, principal: NOAH, role: "member" });
  await pump();
  for (const who of [MIA, NOAH])
    for (const id of [handed, again]) {
      assert.ok((await listed(who, projectId)).includes(id), `${who} sees it in the project`);
      assert.equal(await status(who, "threads.get", { threadId: id }), 200, `${who} opens it`);
    }
  assert.ok(await found(NOAH, "foxlantern"), "a member finds it");
  assert.equal((await listed(MIA, projectId)).includes(reply), false, "a reply to a message does not become a thread of the project");
  assert.notEqual(await status(OUTSIDER, "threads.get", { threadId: handed }), 200, "somebody outside the project does not open it");
  assert.equal(await found(OUTSIDER, "foxlantern"), false, "nor finds it");
});

test("the same handover three times at once, from a thread for some people, makes one thread and posts the job once", async () => {
  const { projectId } = await project("At once");
  const [from, to] = [await agent("Sender"), await agent("Receiver")];
  const start = { kind: "chat", projectId, reach: "people", people: [NOAH], agentIds: [from], title: "Two of us" };
  const few = (await okAs(d, MIA, "threads.start", start)).thread.threadId as string;
  const before = await listed(MIA, projectId);
  const same = { threadId: few, toAgentId: to, note: "count the boxes", idempotencyKey: "handed-at-once" };
  const made = await Promise.all([1, 2, 3].map(async () => (await okAs(d, `${from}+${MIA}`, "chat.handoff", same)).thread.threadId as string));
  await pump();
  assert.equal(new Set(made).size, 1, "all three are told of the same thread");
  assert.deepEqual((await listed(MIA, projectId)).filter((id) => !before.includes(id)), [made[0]], "and there is no other");
  const { messages } = await okAs(d, NOAH, "chat.messages.list", { threadId: made[0] });
  assert.equal(messages.filter((m: { body?: string }) => m.body === "count the boxes").length, 1);
});
