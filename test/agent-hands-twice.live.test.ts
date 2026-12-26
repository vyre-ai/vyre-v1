// A start gives the owner of an agent the right on its folder, under a name made from the agent and the folder. An agent that changes hands twice must not meet that name again.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import { ok } from "./member-key-kit.ts";
import { joinWithNew } from "./one-account-kit.ts";
import { looks, okAs, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a team's agents need a licensed Space
const owner: string = "usr_olivia";
const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : owner }, device: "mac" };
};
const start = (dir: string): Promise<Daemon> => boot(dir, looks, undefined, { providerFetch, session } as never);
let n = 0;
const key = (): string => `hands${++n}`;

test("an agent that changes hands twice, with a start after each time: the server comes up, and only its own person manages its folder", async () => {
  const dir = seededDir();
  let d = await start(dir);
  try {
    const { agent } = await okAs(d, owner, "agents.create", { name: "Spark", role: "You help the team.", idempotencyKey: key() });
    const id = String(agent.agentId ?? agent.id);
    const folder = String((d.db!.all("SELECT folderId FROM agents_agent WHERE id = ?", id)[0] as { folderId: string }).folderId);
    const managers = (): string[] =>
      (d.db!.all("SELECT subjectId FROM access_grants WHERE resourceId = ? AND subjectKind = ? AND level = ?", folder, "person", "manage") as { subjectId: string }[]).map((g) => g.subjectId);
    assert.deepEqual(managers(), [owner]);
    let from = owner;
    for (const to of ["usr_noah", "usr_mia"]) {
      await okAs(d, from, "agents.set_owner", { agentId: id, ownerId: to });
      await d.stop();
      d = await start(dir);
      assert.deepEqual(managers(), [to], "the new person manages the folder, the one before does not");
      from = to;
    }
    // back to somebody who had it before, and a start with nothing new to do
    await okAs(d, from, "agents.set_owner", { agentId: id, ownerId: "usr_noah" });
    for (let i = 0; i < 2; i++) {
      await d.stop();
      d = await start(dir);
      assert.ok(!managers().includes("usr_mia"), "the one before does not manage the folder");
    }
    assert.equal((await okAs(d, "usr_noah", "agents.get", { agentId: id })).agent.ownerId, "usr_noah", "the agent is with the person it went back to");
    await okAs(d, "usr_noah", "agents.update", { agentId: id, patch: { role: "You help Noah." } });
  } finally {
    await d.stop();
  }
});

test("an agent given to somebody who joined by invitation: after a start that person manages its folder, and a suspended person gets nothing", async () => {
  const dir = seededDir();
  let d = await boot(dir, looks, undefined, { providerFetch } as never);
  try {
    const ana = await joinWithNew(d, "ana", "ANAA-2KQX-7HMT-W4PD");
    const ben = await joinWithNew(d, "ben", "BENN-2KQX-7HMT-W4PD");
    const give = async (name: string, to: string): Promise<string> => {
      const { agent } = await ok(d, d.token, "agents.create", { name, role: "You help the team.", idempotencyKey: key() });
      const id = String(agent.agentId ?? agent.id);
      await ok(d, d.token, "agents.set_owner", { agentId: id, ownerId: to });
      return String((d.db!.all("SELECT folderId FROM agents_agent WHERE id = ?", id)[0] as { folderId: string }).folderId);
    };
    const forAna = await give("Spark", ana.personId);
    const forBen = await give("Ember", ben.personId);
    d.db!.run("UPDATE access_principals SET status = ? WHERE id = ?", "suspended", ben.personId);
    await d.stop();
    d = await boot(dir, looks, undefined, { providerFetch } as never);
    const managers = (folder: string): string[] =>
      (d.db!.all("SELECT subjectId FROM access_grants WHERE resourceId = ? AND subjectKind = ? AND level = ?", folder, "person", "manage") as { subjectId: string }[]).map((g) => g.subjectId);
    assert.deepEqual(managers(forAna), [ana.personId]);
    assert.deepEqual(managers(forBen), []);
  } finally {
    await d.stop();
  }
});
