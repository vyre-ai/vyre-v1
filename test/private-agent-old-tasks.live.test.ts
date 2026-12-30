// Tasks from before a private agent closed its own tasks lie open under the Space. The first start of this version puts them under the agent, also one that somebody else has by now, and the second start changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const [mia, noah, owner] = ["usr_mia", "usr_noah", "usr_olivia"] as const;
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const start = (dir: string): Promise<Daemon> => boot(dir, looks, undefined, { providerFetch, session } as never);
let n = 0;
const key = (): string => `old${++n}`;
const opens = (d: Daemon, who: string, taskId: string): Promise<boolean> => okAs(d, who, "tasks.get", { taskId }).then(() => true, () => false);

test("an old task that a private agent once had is closed at the next start, and one still on the team's agent stays open", async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    const agent = async (who: string, name: string, sharing: string): Promise<string> => (await okAs(d, who, "agents.create", { name, role: "Helps", sharing, idempotencyKey: key() })).agent.agentId as string;
    const [diary, clerk] = [await agent(mia, "Diary", "me"), await agent(owner, "Clerk", "everyone")];
    const give = async (who: string, title: string, id: string): Promise<string> => (await okAs(d, who, "tasks.create", { title, assigned: { kind: "agent", id }, idempotencyKey: key() })).task.id as string;
    const on = (who: string, taskId: string, to: unknown) => okAs(d, who, "tasks.assign", { taskId, slot: "assigned", to, idempotencyKey: key() });
    const [has, toPerson, toClerk, team] = [await give(mia, "Letter", diary), await give(mia, "Plan", diary), await give(mia, "Memo", diary), await give(owner, "Rota", clerk)];
    const stays = await give(owner, "Shift", clerk);
    await on(mia, toPerson, { kind: "person", id: mia });
    await on(mia, toClerk, { kind: "agent", id: clerk });
    await on(owner, team, { kind: "person", id: owner });

    // as they were before: straight under the Space, and nobody let in by name
    const rows = d.db!.all("SELECT id, type, label, owner_id, parent_id FROM access_resources") as { id: string; type: string; parent_id: string | null }[];
    const space = rows.find((r) => r.type === "space" && r.parent_id === null)!.id;
    const put = (type: string, entity: string, id: string, payload: unknown) => d.log!.append({ type, sv: 1, trace_id: "ab".repeat(16), actor: "svc_host", vis: "space", entity, entity_id: id, payload } as never);
    const all = [has, toPerson, toClerk, team, stays];
    for (const id of all) await put("resource.created", "resource", id, { ...rows.find((r) => r.id === id)!, parent_id: space });
    for (const g of d.db!.all("SELECT * FROM access_grants") as Record<string, string>[]) if (all.some((id) => Object.values(g).some((v) => String(v).includes(id)))) await put("grant.revoked", "grant", g["id"]!, { grantId: g["id"] });

    for (const when of ["the first start", "the second start"]) {
      await d.stop();
      d = await start(dir);
      for (const [name, id] of Object.entries({ has, toPerson, toClerk })) {
        assert.equal(await opens(d, noah, id), false, `${name} is closed to a colleague after ${when}`);
        assert.equal(await opens(d, owner, id), false, `${name} is closed to the owner of the Space after ${when}`);
        assert.equal(await opens(d, mia, id), true, `${name} is there for Mia after ${when}`);
      }
      assert.equal(await opens(d, noah, stays), true, `the task still on the team's agent is open after ${when}`);
      // taken from the agent by a person, filed nowhere: it is that person's now
      assert.equal(await opens(d, noah, team), false, `a task somebody took back is closed to others after ${when}`);
      assert.equal(await opens(d, owner, team), true, `and there for who has it after ${when}`);
    }
  } finally {
    await d.stop();
  }
});
