// Vyre makes no agent for anybody: a person who joins has none of their own until they make one.
// @reads /modules/agents/impl.ts
import test from "node:test";
import assert from "node:assert/strict";
import { bootHour, invite, join } from "./support/member-hour.ts";

test("a person who joins has no agent of their own, and the one they make is the only one", async () => {
  const h = await bootHour("fresh");
  try {
    const m = h.person("Aina", "aina", "aina@firm.test", "aina horse battery staple 9");
    await join(h, m, await invite(h, m.email), { device: "web" });
    const mine = async (p: typeof m): Promise<string[]> =>
      ((await p.call("agents.list", { section: "personal", limit: 100 })).agents as Array<{ ownerId: string; name: string }>)
        .filter((a) => a.ownerId === p.personId)
        .map((a) => a.name);
    const made = await m.call("agents.create", { name: "Right Hand", sharing: "me" });
    await m.call("agents.set_chief", { agentId: made.agent.agentId });
    assert.deepEqual(await mine(m), ["Right Hand"]);
    assert.deepEqual((await mine(h.owner)).filter((n) => n.includes("Assistant")), [], "the owner was given none either");
  } finally {
    await h.stop();
  }
});
