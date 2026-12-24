// A routine that listens to a channel carries what is said there to its owner, so only somebody the chat itself lets in may set one, and it is asked again at every message (verifier, 22 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, newAgent, seededDir, standIn } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";

test("a member can not set a routine on a closed channel, and one who is removed from it hears nothing more", async () => {
  const session = (h: Record<string, string | undefined>) => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
  };
  const d = await boot(seededDir(), standIn, undefined, { session } as never);
  const runs = (): number => (d.db!.all("SELECT 1 FROM agents_routine WHERE lastRunAt IS NOT NULL") as unknown[]).length;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await d.hooks!.pump!();
  };
  try {
    await connect(d);
    await newAgent(d, "Mira");
    const own = await okAs(d, "usr_mia", "agents.create", { name: "Ears", role: "Listens" });
    const channel = (await okAs(d, "usr_noah", "channels.create", { name: "pay-room", visibility: "invite" })).channel;
    const save = () =>
      okAs(d, "usr_mia", "agents.routine.save", {
        agentId: own.agent.agentId,
        title: "Listen",
        kind: "watch",
        watch: { on: "message", channelId: channel.channelId },
        prompt: "Tell me what was said.",
      });
    await assert.rejects(save(), /There is no channel by that name that you can see/);

    await okAs(d, "usr_noah", "channels.members.add", { channelId: channel.channelId, personIds: ["usr_mia"] });
    await save();
    await okAs(d, "usr_noah", "channels.members.remove", { channelId: channel.channelId, personId: "usr_mia" });
    await okAs(d, "usr_noah", "chat.post", { threadId: channel.mainThreadId, body: "salary 97531" });
    await settle();
    assert.equal(runs(), 0, "removed, so no run starts");

    await okAs(d, "usr_noah", "channels.members.add", { channelId: channel.channelId, personIds: ["usr_mia"] });
    await okAs(d, "usr_noah", "chat.post", { threadId: channel.mainThreadId, body: "welcome back" });
    await settle();
    assert.equal(runs(), 1, "back in, so it hears again");
  } finally {
    await d.stop();
  }
});
