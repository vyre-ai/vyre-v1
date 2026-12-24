// A channel has one lead at most, however an agent is made lead.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, INTAKE, harness, openRaw } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

interface Reply {
  text: string;
  channel: { channelId: string; mainThreadId: string };
  thread: { agents: Array<{ agentId: string; mode: string }> };
}
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: object) => Promise<Reply>>;
const OTHER = "agt_other";

test("adding an agent as lead, new or already there, leaves exactly that one lead", async () => {
  const dana = harness({ raw: openRaw(), principal: { kind: "person", id: DANA } });
  const ch = (await h["channels.create"]!(dana.ctx, { name: "Desk", visibility: "invite", idempotencyKey: "c1" })).channel;
  const leads = async (): Promise<string[]> =>
    (await h["threads.get"]!(dana.ctx, { threadId: ch.mainThreadId })).thread.agents
      .filter((a: { mode: string }) => a.mode === "lead")
      .map((a: { agentId: string }) => a.agentId);
  const add = (agentId: string, mode?: string) =>
    h["channels.agents.add"]!(dana.ctx, { channelId: ch.channelId, agentId, ...(mode ? { mode } : {}) });
  await add(INTAKE, "lead");
  await add(OTHER, "lead");
  assert.deepEqual(await leads(), [OTHER]);
  await add(INTAKE, "lead");
  assert.deepEqual(await leads(), [INTAKE], "an agent already there becomes the lead");
  await add(INTAKE);
  assert.deepEqual(await leads(), [INTAKE], "adding again without a mode changes nothing");
});
