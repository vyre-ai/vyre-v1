// Requests for a yes from before they were closed lie open under the Space. The next start closes them and lets in who they are about, and the start after that changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a request is a task, and a task needs a licensed Space
const [noah, mia, owner] = ["usr_noah", "usr_mia", "usr_olivia"] as const;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const start = (dir: string): Promise<Daemon> => boot(dir, looks, undefined, { providerFetch, session } as never);
let n = 0;
const key = (): string => `asks${++n}`;
const opens = (d: Daemon, who: string, taskId: string): Promise<boolean> => okAs(d, who, "tasks.get", { taskId }).then(() => true, () => false);

test("a request to teach an agent something is closed to colleagues, also one from before this version", async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    // the agent belongs to the owner of the Space, so what a member wants it to remember waits for her yes
    const { agent } = await okAs(d, owner, "agents.create", { name: "Spark", role: "You help the team.", idempotencyKey: key() });
    const { fact } = await okAs(d, noah, "memory.remember", { layer: "person", text: "Dana likes quokkas" });
    const { taskId } = await okAs(d, noah, "memory.promote", { factId: fact.factId, toLayer: "agent", agentId: agent.agentId ?? agent.id });
    assert.match(String(taskId), /^tsk_/, "a request was made");
    const holds = async (when: string): Promise<void> => {
      assert.equal(await opens(d, mia, taskId), false, `a colleague, ${when}`);
      assert.equal(await opens(d, noah, taskId), true, `the person who asks, ${when}`);
      assert.equal(await opens(d, owner, taskId), true, `who decides, ${when}`);
      assert.equal(await opens(d, "usr_adam", taskId), true, `an admin, who may decide in her place, ${when}`);
    };
    await holds("when it is new");

    // as it was before: straight under the Space, and nobody let in by name
    const rows = d.db!.all("SELECT id, type, label, owner_id, parent_id FROM access_resources") as { id: string; type: string; parent_id: string | null }[];
    const space = rows.find((r) => r.type === "space" && r.parent_id === null)!.id;
    const put = (type: string, entity: string, id: string, payload: unknown) => d.log!.append({ type, sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity, entity_id: id, payload } as never);
    await put("resource.created", "resource", taskId, { ...rows.find((r) => r.id === taskId)!, parent_id: space, owner_id: owner });
    const grants = (): Record<string, string>[] => (d.db!.all("SELECT * FROM access_grants") as Record<string, string>[]).filter((g) => Object.values(g).some((v) => String(v).includes(taskId)));
    for (const g of grants()) await put("grant.revoked", "grant", g["id"]!, { grantId: g["id"] });

    await d.stop();
    d = await start(dir);
    await holds("after the first start");
    const made = grants().map((g) => g["id"]).sort();
    await d.stop();
    d = await start(dir);
    await holds("after the second start");
    assert.deepEqual(grants().map((g) => g["id"]).sort(), made, "the second start gives nothing twice");
  } finally {
    await d.stop();
  }
});
