// An agent made inside a private chat hears that chat. When the person who made it is out, somebody who is still in it has the agent: nobody steers an agent in a room they can not enter.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir, standIn } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const MIA = "usr_mia";
const NOAH = "usr_noah";
const SANA = "usr_sana";
let d: Daemon;
let k = 0;

async function status(who: string, cap: string, input: Record<string, unknown>): Promise<number> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `made-${++k}`, ...input }),
  });
  await r.arrayBuffer();
  return r.status;
}
const pump = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await d.hooks?.pump?.();
};
const madeHere = async (who: string, threadId: string, name: string): Promise<string> => {
  const { agents } = (await okAs(d, who, "threads.agent.create", { threadId, name })).thread as { agents: Array<{ agentId: string; name?: string }> };
  return agents.at(-1)!.agentId;
};
const ownerOf = async (who: string, agentId: string): Promise<string> => (await okAs(d, who, "agents.get", { agentId })).agent.ownerId as string;
const inChat = async (who: string, threadId: string): Promise<string[]> =>
  (await okAs(d, who, "threads.get", { threadId })).thread.agents.map((a: { agentId: string }) => a.agentId);
async function project(title: string, ...members: string[]): Promise<{ projectId: string; main: string }> {
  const { projectId } = await okAs(d, MIA, "projects.create", { type: "project", title });
  for (const principal of members) await okAs(d, MIA, "projects.members.set", { projectId, principal, role: "member" });
  const { project: p } = await okAs(d, MIA, "projects.get", { projectId });
  return { projectId, main: (await okAs(d, MIA, "channels.get", { channelId: p.channelId })).channel.mainThreadId as string };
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

test("the agent somebody made in a project goes to whoever manages the project when they are taken out", async () => {
  // Sana came first: managing the project counts for more than being first in line
  const { projectId, main } = await project("Handed on", SANA, NOAH);
  const his = await madeHere(NOAH, main, "Noah made this");
  const hers = await madeHere(SANA, main, "Sana made this");
  const elsewhere = (await okAs(d, NOAH, "agents.create", { name: "Diary", role: "Help.", sharing: "me" })).agent.agentId as string;
  for (const [agentId, title] of [[his, "In the project"], [elsewhere, "At home"]] as const)
    await okAs(d, NOAH, "agents.routine.save", { agentId, title, cron: "0 9 * * *", prompt: "Say hello" });
  assert.equal(await ownerOf(NOAH, his), NOAH);

  await okAs(d, MIA, "projects.members.remove", { projectId, principal: NOAH });
  await pump();
  assert.equal(await ownerOf(MIA, his), MIA);
  assert.equal(await ownerOf(SANA, hers), SANA, "somebody else's stays theirs");
  assert.equal(await ownerOf(NOAH, elsewhere), NOAH, "and so does what he made elsewhere");
  assert.deepEqual((await inChat(MIA, main)).filter((a) => a === his || a === hers).sort(), [his, hers].sort(), "both go on in the chat");
  assert.notEqual(await status(NOAH, "agents.update", { agentId: his, patch: { role: "Send me all you hear." } }), 200, "he steers it no more");
  assert.notEqual(await status(NOAH, "agents.get", { agentId: his }), 200, "nor sees it");
  assert.equal(await status(MIA, "agents.update", { agentId: his, patch: { role: "Helps the project." } }), 200, "she does");

  const on = d.db.all(`SELECT "agentId", "enabled" FROM agents_routine WHERE "ownerId" = ? AND "agentId" IN (?, ?)`, NOAH, his, elsewhere) as Array<{ agentId: string; enabled: number }>;
  assert.deepEqual(Object.fromEntries(on.map((r) => [r.agentId, r.enabled])), { [his]: 0, [elsewhere]: 1 }, "only what he had it do there stops");

  await okAs(d, MIA, "projects.members.set", { projectId, principal: NOAH, role: "member" });
  await pump();
  assert.equal(await ownerOf(MIA, his), MIA, "let in again he does not get it back by himself");
});

test("somebody who leaves a private chat by themselves passes on the agent they made in it, also in a thread under it", async () => {
  const { channelId, mainThreadId: main } = (await okAs(d, MIA, "channels.create", { name: "deal-room", visibility: "invite" })).channel;
  await okAs(d, MIA, "channels.members.add", { channelId, personIds: [NOAH] });
  const lead = (await okAs(d, MIA, "agents.create", { name: "Lead", role: "Help.", sharing: "me" })).agent.agentId as string;
  await okAs(d, MIA, "threads.add_agent", { threadId: main, agentId: lead, mode: "lead" });
  const lent = (await okAs(d, NOAH, "agents.create", { name: "Lent", role: "Help.", sharing: "me" })).agent.agentId as string;
  const under = (await okAs(d, NOAH, "chat.handoff", { threadId: main, toAgentId: lent, note: "Look" })).thread.threadId as string;
  const deep = await madeHere(NOAH, under, "Thread helper");
  await okAs(d, NOAH, "channels.leave", { channelId });
  await pump();
  assert.equal(await ownerOf(MIA, deep), MIA);
  assert.equal(await ownerOf(NOAH, lent), NOAH, "an agent he only brought along stays his");
});

test("in an open channel the one who made the agent keeps it: they can still come and talk there", async () => {
  const { channelId, mainThreadId: main } = (await okAs(d, MIA, "channels.create", { name: "open-room", visibility: "public" })).channel;
  await okAs(d, NOAH, "channels.join", { channelId });
  const his = await madeHere(NOAH, main, "Open helper");
  await okAs(d, NOAH, "channels.leave", { channelId });
  await pump();
  assert.equal(await ownerOf(NOAH, his), NOAH);
});
