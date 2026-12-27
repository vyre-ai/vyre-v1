// On a running Vyre: an agent that sits in a closed project or a closed channel tells their names only to people who may open them. What it finds for a person is what that person may see (lib/agent-asker.ts).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { bootReach, PEOPLE } from "./support/reach-kit.ts";

let r: Awaited<ReturnType<typeof bootReach>>;
before(async () => {
  r = await bootReach();
});
after(async () => {
  await r?.stop();
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await r.d.hooks?.pump?.();
};
const agent = async (who: string, name: string, sharing: string): Promise<string> =>
  (await r.must(who as never, "agents.create", { name, role: "You help.", sharing })).agent.agentId as string;

/** What the agent's own search answers when this person asks it, in a chat of the two. */
async function finds(who: string, bot: string, q: string): Promise<string> {
  const thread = (await r.must(who as never, "chat.start", { kind: "chat", agentIds: [bot] })).thread.threadId as string;
  const got = (await r.chain(who as never, [{ k: "x", tool: "search_query", input: () => ({ q }) }], undefined, bot, thread))["x"];
  assert.equal(got?.ok, true, JSON.stringify(got).slice(0, 800));
  return got!.text;
}

test("a shared agent in a closed project and a closed channel: an outsider who asks it hears no name, somebody inside hears both", { timeout: 600_000 }, async () => {
  const bot = await agent("owner", "Botty", "everyone");
  const p = await r.must("member", "projects.create", { type: "project", title: "Zebrafinch takeover", members: [{ principal: bot, role: "member" }] });
  await r.must("member", "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  await r.must("member", "channels.create", { name: "Zebrafinch-room", visibility: "invite", memberIds: [], agentIds: [bot] });
  await settle();
  const outside = await finds("usr_mia", bot, "zebrafinch");
  assert.doesNotMatch(outside, /Zebrafinch takeover|Zebrafinch-room/);
  const inside = await finds("member", bot, "zebrafinch");
  assert.match(inside, /Zebrafinch takeover/);
  assert.match(inside, /Zebrafinch-room/);
});

test("a person taken out of a closed project: their own agent, still in its chat, does not tell them its name", { timeout: 600_000 }, async () => {
  const own = await agent("member", "Noahs helper", "me");
  const p = await r.must("owner", "projects.create", { type: "project", title: "Ocelot merger", members: [{ principal: PEOPLE.member, role: "member" }] });
  await r.must("owner", "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  await settle();
  const channelId = (await r.must("owner", "projects.get", { projectId: p.projectId })).project.channelId as string;
  const main = (await r.must("owner", "channels.get", { channelId })).channel.mainThreadId as string;
  await r.must("member", "threads.add_agent", { threadId: main, agentId: own });
  // the one who leads the chat stays when its owner is taken out
  await r.must("owner", "threads.agent_settings.set", { threadId: main, agentId: own, mode: "lead" });
  await settle();
  assert.match(await finds("member", own, "ocelot"), /Ocelot merger/);
  await r.must("owner", "projects.members.remove", { projectId: p.projectId, principal: PEOPLE.member });
  await settle();
  const { agents } = (await r.must("owner", "threads.get", { threadId: main })).thread as { agents: { agentId: string }[] };
  assert.ok(agents.some((a) => a.agentId === own), "the agent still sits there");
  assert.doesNotMatch(await finds("member", own, "ocelot"), /Ocelot merger/);
});
