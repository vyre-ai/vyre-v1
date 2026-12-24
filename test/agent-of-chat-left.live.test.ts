// An agent made inside a private chat belongs to that chat. When its person leaves, it goes to the next member in the chat, who also gets the chat, and it pauses when no member is left. The Space's owner,
// who can not open the chat, gets neither the agent nor its name. The same when an admin removes the person.
import test from "node:test";
import assert from "node:assert/strict";
import { waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // the line to the owner is a task, and a task needs a licensed Space

const PRIVATE = ["DivorcePapers", "SickNote", "GuestTalk", "BoardRoom", "SkipTalk"];

for (const how of ["leaves", "is removed"] as const)
  test(`somebody ${how}: the agent of a private chat goes to who is left in the chat, or pauses`, async () => {
    const { d, stop } = await world();
    try {
      const chatOf = new Map<string, string>();
      const agentIn = async (threadId: string, name: string) => {
        const made = await okAs(d, "usr_mia", "threads.agent.create", { threadId, name });
        return String(made.agentId ?? made.agent?.agentId);
      };
      const chatWith = async (name: string, others: string[]) => {
        const threadId = String(
          (await okAs(d, "usr_mia", "threads.start", { kind: "chat", title: "Talk", agentIds: ["agt_helper"] })).thread.threadId,
        );
        for (const personId of others) await okAs(d, "usr_mia", "threads.members.add", { threadId, personId });
        const agentId = await agentIn(threadId, name);
        chatOf.set(agentId, threadId);
        return agentId;
      };
      const channelWith = async (name: string, visibility: "public" | "invite") => {
        const { channel } = await okAs(d, "usr_mia", "channels.create", {
          name: `room-${visibility}`,
          visibility,
          memberIds: ["usr_noah"],
        });
        return agentIn(String(channel.threadId ?? channel.mainThreadId ?? channel.mainThread), name);
      };
      // who is first in line is suspended or a guest: chat and agent both pass them by
      const skips = await chatWith("SkipTalk", ["usr_adam", "usr_tess", "usr_sana"]);
      await ok(d, "members.suspend", { personId: "usr_adam" });
      const shared = await chatWith("DivorcePapers", ["usr_noah"]);
      const lonely = await chatWith("SickNote", []);
      const withGuest = await chatWith("GuestTalk", ["usr_tess"]);

      const invited = await channelWith("BoardRoom", "invite");
      const open = await channelWith("OpenDesk", "public");

      if (how === "leaves") await okAs(d, "usr_mia", "spaces.leave", { confirm: true });
      else {
        const plan = await ok(d, "members.remove_preview", { personId: "usr_mia" });
        assert.equal(plan.pausesPrivateAgents, 2, "the two nobody can take over: a number, no names");
        const seen = JSON.stringify(plan);
        for (const name of PRIVATE) assert.ok(!seen.includes(name), `${name} is not in the plan`);
        await ok(d, "members.remove", { personId: "usr_mia", plan: [] });
      }
      await d.hooks?.pump?.();

      const row = (id: string) => ({
        ...(d.db!.all("SELECT ownerId, paused FROM agents_agent WHERE id = ?", id)[0] as object),
      });
      const holder = (id: string) =>
        (d.db!.all("SELECT owner_id FROM access_resources WHERE id = ?", id)[0] as { owner_id: string }).owner_id;
      assert.deepEqual(row(shared), { ownerId: "usr_noah", paused: 0 }, "Noah is in the chat and gets its agent");
      assert.equal(holder(shared), "usr_noah");
      assert.deepEqual(row(lonely), { ownerId: "usr_mia", paused: 1 }, "nobody is left in the chat");
      assert.deepEqual(row(withGuest), { ownerId: "usr_mia", paused: 1 }, "a guest is not given an agent");
      assert.deepEqual(row(invited), { ownerId: "usr_noah", paused: 0 }, "an invite-only channel is private too");
      assert.deepEqual(row(open), { ownerId: "usr_olivia", paused: 0 }, "an open channel's agent goes to the owner");
      assert.deepEqual(row(skips), { ownerId: "usr_sana", paused: 0 }, "the first active member of the Space gets it");
      const starter = (id: string) =>
        (d.db!.all("SELECT starter FROM chat_thread WHERE id = ?", chatOf.get(id)!)[0] as { starter: string }).starter;
      await waitFor(async () => (starter(shared) === "usr_noah" ? true : null));
      for (const id of [shared, lonely, withGuest, skips])
        assert.equal(starter(id), (row(id) as { ownerId: string }).ownerId, "the chat and its agent have the same person");
      const told = JSON.stringify(await ok(d, "tasks.list", { scope: "all" }));
      if (how === "leaves") assert.ok(told.includes("OpenDesk"), "the owner is told about the open channel's agent");
      for (const name of PRIVATE) assert.ok(!told.includes(name), `${name} is not named`);
    } finally {
      await stop();
    }
  });
