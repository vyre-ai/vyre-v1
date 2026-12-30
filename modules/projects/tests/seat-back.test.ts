import test from "node:test";
import assert from "node:assert/strict";
import { BOT, harness } from "../fixtures/harness.ts";
import { mkProject } from "../fixtures/seed.ts";
import { onChatErased } from "../handlers/rechat.ts";
import { consumers } from "../impl.ts";
import { projectBy } from "../projections.ts";

async function start() {
  const h = harness();
  const p = (await mkProject(h, { members: [{ principal: BOT, role: "member" }] })) as { projectId: string };
  const old = projectBy(h.db, p.projectId)!.channelId!;
  h.clear();
  const erase = () => { h.world.channels.delete(old); return onChatErased(h.ctx, { id: "evt_1", name: "channel.erased", payload: { channelId: old } }); };
  return { h, p, erase };
}
const back = (h: ReturnType<typeof harness>) => consumers["projects.agent_back"].run(h.ctx as never, { payload: { agentId: BOT } });
const added = (h: ReturnType<typeof harness>) => h.only("channels.agents.add").length;

test("restored while the new chat is still being made: it still gets its seat", async () => {
  const { h, erase } = await start();
  h.world.trashed.push(BOT);
  const remove = h.world.handlers["channels.agents.remove"]!;
  let restored: Promise<unknown> | undefined;
  h.world.handlers["channels.agents.remove"] = (i, o) => { h.world.trashed.splice(0); restored = back(h); return remove(i, o); };
  await erase();
  await restored;
  assert.equal(added(h), 1, "nobody ever seats it");
});

test("sent to the Trash again before the restore is handled: no seat", async () => {
  const { h, erase } = await start();
  h.world.trashed.push(BOT);
  await erase();
  h.clear();
  await back(h);
  assert.equal(added(h), 0, "a trashed agent was seated");
});
