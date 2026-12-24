// agents.create names the owner it was given, end to end through the door (seed finding, 17 Dec): the agent row, the access engine and the folder grant all follow ownerId.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, seededDir } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const PEOPLE = ["usr_olivia", "usr_adam", "usr_mia", "usr_noah"];
let n = 0;
type Reply = { status: number; data: { agent: { agentId: string; ownerId: string } } };
async function as(d: Daemon, who: string, cap: string, input: Record<string, unknown>): Promise<Reply> {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `co-${++n}`, ...input }),
  });
  const body = (await r.json()) as { data?: unknown; error?: unknown };
  return { status: r.status, data: (body.data ?? body) as Reply["data"] };
}

test("an admin who names an owner in agents.create makes the agent theirs from the start", async () => {
  const d = await boot(seededDir(), undefined, undefined, {
    session: (h: Record<string, string | undefined>) => {
      const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
      return PEOPLE.includes(id) ? { space: "spc_core", principal: { kind: "person", id }, device: "mac" } : null;
    },
  } as never);
  try {
    const made = await as(d, "usr_olivia", "agents.create", { name: "Mira", role: "Builder", ownerId: "usr_mia", sharing: "everyone" });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const agentId = String(made.data.agent.agentId);
    assert.equal(made.data.agent.ownerId, "usr_mia");
    const got = await as(d, "usr_olivia", "agents.get", { agentId });
    assert.equal(got.data.agent.ownerId, "usr_mia");
    // a member may not hand an agent to someone else at birth
    const refused = await as(d, "usr_noah", "agents.create", { name: "Sneak", role: "x", ownerId: "usr_mia" });
    assert.notEqual(refused.status, 200);
    // nor open one to everyone: told so before anything is made, so the same name is still free for one of their own
    const open = await as(d, "usr_noah", "agents.create", { name: "Open", role: "x", sharing: "everyone" });
    assert.equal(open.status, 403, JSON.stringify(open.data));
    assert.match(JSON.stringify(open.data), /Only an admin can share with everyone/);
    const own = await as(d, "usr_noah", "agents.create", { name: "Open", role: "x", sharing: "me" });
    assert.equal(own.status, 200, JSON.stringify(own.data));
  } finally {
    await d.stop();
  }
});
