// On a running Vyre, with a plain member asking: the card tells them who can see the project, and an owner who has to answer does not read the name of an agent that is not theirs to see.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, connect, hostLog, seededDir, waitFor } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

const OWNER = "usr_olivia";
const MIA = "usr_mia";
interface Hold { taskId: string; capName: string }

test("a member reads who can see the new project, and an owner who answers reads no private name", async () => {
  const dir = seededDir();
  const session = (h: Record<string, string | undefined>): unknown => {
    const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : OWNER }, device: "mac" };
  };
  const d = await boot(dir, undefined, undefined, { session } as never);
  try {
    await connect(d);
    const folder = (await okAs(d, OWNER, "vault.folders.create", { name: "Team AI", scope: "shared" })).folder.id;
    await okAs(d, OWNER, "providers.add", { providerKey: "anthropic", connection: "api_key", apiKey: "sk-ant-api03-test-card-0123456789", scope: "shared", name: "Team Claude", folderId: folder }); // secret-scan: fake
    const agent = async (name: string): Promise<string> => (await okAs(d, MIA, "agents.create", { name, role: "Help.", sharing: "me" })).agent.agentId;
    const ledger = await agent("Ledger");
    const quiet = await agent("Quietone");
    const seen = new Set<string>();
    const cardFor = async (who: string, title: string): Promise<Record<string, string>> => {
      const { thread } = await okAs(d, MIA, "chat.start", { kind: "chat", agentIds: [ledger] });
      await okAs(d, MIA, "threads.set_mode", { threadId: thread.threadId, mode: "ask" });
      const call = { type: "project", title, members: [{ principal: ledger, role: "reviewer" }, { principal: ledger, role: "guest" }, { principal: quiet, role: "member" }], idempotencyKey: title };
      await okAs(d, MIA, "chat.post", { threadId: thread.threadId, body: `TOOL projects_create ${JSON.stringify(call)}`, mentions: [{ kind: "agent", id: ledger }] });
      const hold = await waitFor(async () => {
        await d.hooks?.pump?.();
        return ((await okAs(d, who, "gate.holds.list", { states: ["held"] })).holds as Hold[]).find((h) => !seen.has(h.taskId)) ?? null;
      }, 20_000, () => hostLog(d));
      seen.add(hold.taskId);
      const { task } = await okAs(d, who, "tasks.get", { taskId: hold.taskId });
      return Object.fromEntries((task.blocks[0].data.rows ?? []).map((r: { label: string; text: string }) => [r.label, r.text]));
    };
    const mine = await cardFor(MIA, "Office move");
    const last = [...seen].at(-1)!;
    assert.equal(mine["Members"], "Ledger (agent) as reviewer");
    assert.equal(mine["Not added yet"], "Quietone (agent). You can add them once it is made.");
    assert.equal(mine["Who can see it"], "Everyone in the Space can open its page and files. Only members can read its chat.");

    // Mia hands her card to the owner: the name of her private agent does not go with it
    await okAs(d, MIA, "tasks.assign", { taskId: last, slot: "approver", to: { kind: "person", id: OWNER } });
    const { task: passed } = await okAs(d, OWNER, "tasks.get", { taskId: last });
    assert.ok(!JSON.stringify(passed).includes("Quietone"), "the new reader gets no private name");
    const rows = Object.fromEntries(passed.blocks[0].data.rows.map((x: { label: string; text: string }) => [x.label, x.text]));
    assert.equal(rows["Name"], "Office move");
    assert.equal(rows["Lead"], "Mia Chen");
    assert.equal(rows["Not added yet"], `${quiet} (agent). Mia Chen can add them once it is made.`);

    await okAs(d, OWNER, "gate.rules.set", { act: "authority", scope: "space", mode: "hold", approvers: "owner" });
    const theirs = await cardFor(OWNER, "Second move");
    assert.equal(theirs["Lead"], "Mia Chen", "a name every reader may see is still a name");
    assert.equal(theirs["Not added yet"], `${quiet} (agent). Mia Chen can add them once it is made.`);
    assert.match(theirs["Who can see it"] ?? "", /^Everyone in the Space/);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
