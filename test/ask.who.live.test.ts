// A card that asks about people in a chat, channel, group or project names the person and the place. When it can not, nobody is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { boot, connect, hostLog, seededDir, standIn, waitFor } from "./memory-live-kit.ts";
import { session } from "./private-answers-kit.ts";
import { okAs, providerFetch } from "./vault-turn-asker-kit.ts";
process.env["VYRE_DEV_LICENSE"] = "1";

type Card = { task: { title: string; summary?: string; blocks?: { data?: Record<string, unknown> }[] } };

test("an agent asking to add someone to a chat or a channel: the card names who and where", { timeout: 115_000 }, async () => {
  const d = await boot(seededDir(), standIn, undefined, { providerFetch, session } as never);
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  try {
    await connect(d);
    const o = (cap: string, input: object) => okAs(d, "usr_olivia", cap, { ...input });
    const agentId = String((await o("agents.create", { name: "Mira", role: "Helps" })).agent.agentId);
    const chat = String((await o("threads.start", { kind: "chat", agentIds: [agentId], title: "Lunch" })).thread.threadId);
    const channelId = String((await o("channels.create", { name: "kitchen", visibility: "public" })).channel.channelId);
    await o("channels.agents.add", { channelId, agentId, mode: "listen" });
    await o("access.share", { resource: { type: "channel", id: channelId }, subject: { kind: "agent", id: agentId }, level: "manage" });
    const project = await o("projects.create", { type: "project", title: "Zanzibar" });
    await o("access.share", { resource: { type: "record", id: project.recordId }, subject: { kind: "agent", id: agentId }, level: "manage" });
    const noah = String((await o("access.principals.get", { principal: { kind: "person", id: "usr_noah" } })).principal.name);
    const ask = (tool: string, input: object) =>
      o("chat.post", { threadId: chat, body: `TOOL ${tool} ${JSON.stringify(input)}`, mentions: [{ kind: "agent", id: agentId }] });
    const card = async (cap: string) =>
      waitFor(
        async () => {
          const rows = (await o("tasks.needs_you", {})).items as Card[];
          return rows.find((r) => JSON.stringify(r.task).includes(`"${cap}"`)) ?? null;
        },
        40_000,
        () => hostLog(d),
      );
    const said = (c: Card) => [c.task.title, c.task.summary ?? ""].join(" | ");

    await ask("threads_members_add", { threadId: chat, personId: "usr_noah" });
    const one = await card("threads.members.add");
    assert.match(said(one), new RegExp(`Mira wants to add ${noah} to the chat “Lunch”`));
    assert.equal(one.task.blocks?.[0]?.data?.["wants"], `add ${noah} to the chat “Lunch”`);

    await ask("channels_members_add", { channelId, personIds: ["usr_noah"] });
    assert.match(said(await card("channels.members.add")), new RegExp(`add ${noah} to #kitchen`));

    await ask("projects_members_set", { projectId: project.projectId, principal: "usr_noah", role: "member", idempotencyKey: "who-p" });
    assert.match(said(await card("projects.members.set")), new RegExp(`add ${noah} to the project Zanzibar as a member`));

    // a person nobody knows: no card at all, so there is nothing to say yes to
    await ask("threads_members_add", { threadId: chat, personId: "usr_nobody" });
    const refused = await waitFor(
      async () => {
        const all = JSON.stringify((await o("chat.messages.list", { threadId: chat })).messages);
        return all.includes("who or where") ? all : null;
      },
      40_000,
      () => hostLog(d),
    );
    assert.ok(refused);
    const rows = (await o("tasks.needs_you", {})).items as Card[];
    assert.ok(!JSON.stringify(rows).includes("usr_nobody"), "nobody was asked");

    // a chat with no name is called by who is in it
    const mine = String((await o("threads.start", { kind: "chat", agentIds: [agentId] })).thread.threadId);
    await o("chat.post", { threadId: mine, body: `TOOL threads_members_add ${JSON.stringify({ threadId: mine, personId: "usr_olivia" })}`, mentions: [{ kind: "agent", id: agentId }] });
    const unnamed = await waitFor(
      async () => ((await o("tasks.needs_you", {})).items as Card[]).find((r) => /the chat with/.test(said(r))) ?? null,
      40_000,
      () => hostLog(d),
    );
    const olivia = String((await o("access.principals.get", { principal: { kind: "person", id: "usr_olivia" } })).principal.name);
    assert.match(said(unnamed), new RegExp(`add ${olivia} to the chat with .*Mira`));
  } finally {
    clearInterval(pumping);
    await d.stop();
  }
});
