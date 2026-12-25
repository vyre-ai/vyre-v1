// Chief of Staff is a mark a person moves between their own agents. The privacy of an old Assistant never loosens; only the mark and its powers move.
// @reads /modules/agents/impl.ts
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, LEO, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { oldAssistant } from "../fixtures/old-assistant.ts";

type Row = { agentId: string; kind: string; chief?: boolean };
type Out = { agentId: string; agent: Row; agents: Row[] };
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: object) => Promise<Out>>;
type Refusal = { code?: string; details?: { reason?: string }; error?: { code?: string; details?: { reason?: string } } };
const born = (id: string, name: string) => ({ payload: { principalId: id, kind: "person", name } });
const reason = (want: string) => (e: unknown) => ((e as Refusal).error?.details?.reason ?? (e as Refusal).details?.reason) === want;
const code = (want: string) => (e: unknown) => ((e as Refusal).error?.code ?? (e as Refusal).code) === want;

const world = async () => {
  const hn = harness();
  const [first] = await oldAssistant(hn.ctx, born(DANA, "Dana Reyes"));
  const scout = (await h["agents.create"]!(hn.ctx, { name: "Scout", sharing: "me", idempotencyKey: "s" })).agent;
  hn.clear();
  return { hn, first: first!, scout: scout.agentId as string };
};
const mine = async (hn: Harness, person = DANA) =>
  (await h["agents.list"]!(hn.person(person), { limit: 100 })).agents;

test("a person's first Assistant is their Chief of Staff, and only theirs is marked", async () => {
  const { hn, first, scout } = await world();
  const rows = await mine(hn);
  assert.equal(rows.find((a) => a.agentId === first)!.chief, true);
  assert.equal(rows.find((a) => a.agentId === scout)!.chief, undefined);
});

test("handing over the mark: the new one is private and first in the list, the old one stays private", async () => {
  const { hn, first, scout } = await world();
  const out = await h["agents.set_chief"]!(hn.ctx, { agentId: scout });
  assert.deepEqual([out.agent.agentId, out.agent.kind, out.agent.chief], [scout, "assistant", true]);
  const rows = await mine(hn);
  assert.equal(rows[0]!.agentId, scout, "screens that take the first Assistant take the Chief of Staff");
  const old = rows.find((a) => a.agentId === first)!;
  assert.deepEqual([old.kind, old.chief], ["assistant", undefined]);
  assert.deepEqual(await h["agents.assistant_of"]!(hn.ctx, { personId: DANA }), { agentId: scout });
  // neither is visible to a teammate, even one who may view everything
  hn.allowOnly(() => true);
  const theirs = (await mine(hn, LEO)).map((a) => a.agentId);
  assert.ok(!theirs.includes(first) && !theirs.includes(scout));
  // access is told both: who has the powers now and who no longer does, and both stay private
  assert.deepEqual(
    hn.named("agent.privacy_set").map((e) => e.payload),
    [
      { agentId: first, ownerId: DANA, private: true },
      { agentId: scout, ownerId: DANA, private: true, assistant: true },
    ],
  );
});

test("the Chief of Staff cannot be deleted or handed over; the former one can be deleted but never handed over", async () => {
  const { hn, first, scout } = await world();
  await h["agents.set_chief"]!(hn.ctx, { agentId: scout });
  await assert.rejects(() => h["agents.delete"]!(hn.ctx, { agentId: scout }), reason("assistant_stays"));
  await assert.rejects(() => h["agents.set_owner"]!(hn.ctx, { agentId: first, ownerId: LEO }), reason("assistant_stays"));
  assert.deepEqual(await h["agents.delete"]!(hn.ctx, { agentId: first }), { deleted: true });
});

test("the mark goes back, and pressing it on the one that has it changes nothing", async () => {
  const { hn, first, scout } = await world();
  await h["agents.set_chief"]!(hn.ctx, { agentId: scout });
  hn.clear();
  await h["agents.set_chief"]!(hn.ctx, { agentId: scout });
  assert.deepEqual(hn.names(), []);
  const back = await h["agents.set_chief"]!(hn.ctx, { agentId: first });
  assert.equal(back.agent.chief, true);
  assert.deepEqual(await h["agents.assistant_of"]!(hn.ctx, { personId: DANA }), { agentId: first });
});

test("only the person, in person, and only for their own agent", async () => {
  const { hn, first, scout } = await world();
  // the agent itself, or any agent acting for the person, cannot give itself the mark
  await assert.rejects(
    () => h["agents.set_chief"]!(hn.as({ kind: "agent", id: scout }, DANA), { agentId: scout }),
    reason("person_only"),
  );
  // somebody else's agent, though the caller may manage everything in the Space
  const leos = (await h["agents.create"]!(hn.person(LEO), { name: "Leos", idempotencyKey: "l" })).agent.agentId;
  await assert.rejects(() => h["agents.set_chief"]!(hn.ctx, { agentId: leos }), code("permission.no_grant"));
  assert.deepEqual(await h["agents.assistant_of"]!(hn.ctx, { personId: DANA }), { agentId: first });
});

test("an outside agent, a teammate and a shared agent are refused, and so is one whose sharing cannot be read", async () => {
  const { hn, first, scout } = await world();
  const outside = (await h["agents.outside.connect"]!({ ...hn.ctx, depth: 1 } as never, { clientName: "Other" })).agentId;
  await assert.rejects(() => h["agents.set_chief"]!(hn.ctx, { agentId: outside }), reason("outside"));
  hn.world.handlers["projects.get"] = () => ({ project: { projectId: "prj_1" } });
  const mate = (await h["agents.create"]!(hn.ctx, { name: "Mate", projectId: "prj_1", idempotencyKey: "m" })).agent;
  await assert.rejects(() => h["agents.set_chief"]!(hn.ctx, { agentId: mate.agentId }), reason("teammate"));
  const shares = hn.world.handlers["access.shares_of"]!;
  hn.world.handlers["access.shares_of"] = () => ({
    shares: [{ grant: { subject: { kind: "person", id: LEO } } }],
  });
  await assert.rejects(() => h["agents.set_chief"]!(hn.ctx, { agentId: scout }), reason("shared"));
  delete hn.world.handlers["access.shares_of"];
  await assert.rejects(() => h["agents.set_chief"]!(hn.ctx, { agentId: scout }), code("internal.unavailable"));
  hn.world.handlers["access.shares_of"] = shares;
  assert.deepEqual(await h["agents.assistant_of"]!(hn.ctx, { personId: DANA }), { agentId: first });
});
