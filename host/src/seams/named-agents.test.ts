// Which agents count as shared by name only, and what goes to the new owner with one. The whole way on a real server is host/tests/agent.owner.named.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import type { GrantRow } from "../../../kernel/src/authorize/types.ts";
import { handOnClosedAgents } from "./chat-agents.ts";
import { leftByName } from "./named-agents.ts";

const RUBY = "usr_ruby",
  SAM = "usr_sam";
function shared(...grants: Partial<GrantRow>[]): AccessSnapshot {
  const snap = new AccessSnapshot();
  for (const id of [RUBY, SAM]) snap.putPrincipal({ id, kind: "person", status: "active" });
  grants.forEach((g, i) =>
    snap.putGrant({
      id: `gnt_${i}`,
      subject_kind: "actor",
      subject_id: SAM,
      resource_type: "agent",
      resource_id: "agt_a",
      level: "edit",
      ...g,
    } as GrantRow),
  );
  return snap;
}
const keeper = (source?: string): Partial<GrantRow> => ({
  subject_kind: "role",
  subject_id: "rol_admin",
  level: "manage",
  ...(source ? { source } : {}),
});

test("the admins that Only people added keeps on an agent do not make it the team's", () => {
  const next = (snap: AccessSnapshot) => [...leftByName(snap, RUBY, [{ agentId: "agt_a" }])];
  assert.deepEqual(next(shared({}, keeper("audience"))), [["agt_a", [SAM]]]);
  assert.deepEqual(next(shared({}, keeper())), [], "a role somebody chose does");
});

test("an agent made for a project follows its project, also when it is shared by name", () => {
  assert.deepEqual([...leftByName(shared({}), RUBY, [{ agentId: "agt_a", madeFor: "prj_1" }])], []);
});

test("the folder goes along with its agent, and every other agent of the person stays behind", async () => {
  const calls: [string, unknown][] = [];
  const agents = [
    { agentId: "agt_a", folderId: "fld_a" },
    { agentId: "agt_diary", folderId: "fld_diary" },
  ];
  const call = (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "agents.folders_of") return Promise.resolve(agents);
    calls.push([cap, input]);
    return Promise.resolve(1);
  };
  const snap = shared({});
  await handOnClosedAgents({ call, access: () => snap } as Parameters<typeof handOnClosedAgents>[0], RUBY);
  const move = (type: string, id: string) => ["access.transfer_ownership", { resource: { type, id }, from: RUBY, to: SAM }];
  assert.deepEqual(calls, [
    move("folder", "fld_a"),
    move("agent", "agt_a"),
    ["agents.reassign_owned", { person: RUBY, kind: "agents", action: "reassign", to: SAM, keep: ["agt_diary"] }],
  ]);
});
