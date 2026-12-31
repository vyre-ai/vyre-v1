// An agent profile's two lists: what the list says is what the Gate does at the moment of the act, a press moves a line, and no press frees what must always ask.
import test from "node:test";
import assert from "node:assert/strict";
import { inChatHarness as harness, codeOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bot } from "../fixtures/seed.ts";
const sana = { kind: "person" as const, id: "usr_sana" };

const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
/** the agent store answers for the agents this person can see, and "not found" for any other */
const agents = (h: Harness): Harness => {
  h.callee("agents.get", (input) => {
    if (input.agentId !== bot.id) throw Object.assign(new Error("That agent does not exist."), { error: { code: "validation.not_found" } });
    return { agent: { id: bot.id } };
  });
  return h;
};
const admin = () => agents(harness({ authorize: () => true }));
const lines = async (h: Harness): Promise<Record<string, { asks: boolean; locked?: string; until?: number; still?: string }>> =>
  Object.fromEntries((await h.call("gate.agent_lines.get", { agentId: bot.id }, alice as never)).lines.map((l: { act: string }) => [l.act, l]));
const set = (h: Harness, act: string, asks: boolean, who: unknown = alice) => h.call("gate.agent_lines.set", { agentId: bot.id, act, asks }, who as never);
/** what the Gate asks at the act: true when a grant lifts the default hold */
const freed = async (h: Harness, act = "send"): Promise<boolean> =>
  (await h.call("gate.grants.take", { act, targets: ["lee@acme.test"], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap: "mail.send", plain: true } }, gate)).granted;

test("a new agent asks before anything leaves, and one press each way changes what the Gate does", async () => {
  const h = admin();
  assert.equal((await lines(h))["send"]!.asks, true);
  assert.equal(await freed(h), false);
  await set(h, "send", false);
  const after = (await lines(h))["send"]!;
  assert.equal(after.asks, false);
  assert.equal(after.until, undefined, "it stays until taken back");
  assert.equal(await freed(h), true);
  await set(h, "send", true);
  assert.equal((await lines(h))["send"]!.asks, true);
  assert.equal(await freed(h), false);
});

test("money and company connections cannot be moved, by an admin either", async () => {
  const h = admin();
  for (const act of ["pay", "connection_change"]) {
    assert.ok((await lines(h))[act]!.locked, act);
    await assert.rejects(() => set(h, act, false), (e) => codeOf(e) === "validation.precondition_failed", act);
  }
});

test("a rule for everyone wins: the line says so and will not move", async () => {
  const h = admin();
  await h.call("gate.rules.set", { act: "send", scope: "space", mode: "hold" }, alice as never);
  assert.ok((await lines(h))["send"]!.locked);
  await assert.rejects(() => set(h, "send", false), (e) => codeOf(e) === "validation.precondition_failed");
});

test("where everyone is let through, a line can ask again and be freed again", async () => {
  const h = admin();
  await h.call("gate.rules.set", { act: "post", scope: "space", mode: "allow" }, alice as never);
  assert.equal((await lines(h))["post"]!.asks, false);
  await set(h, "post", true);
  assert.equal((await lines(h))["post"]!.asks, true);
  await set(h, "post", false);
  assert.equal((await lines(h))["post"]!.asks, false);
});

test("an agent cannot move its own line, and a person who is no admin cannot let it send", async () => {
  const h = agents(harness());
  await assert.rejects(() => set(h, "send", false, bot), (e) => codeOf(e) === "permission.role_lacks_permission");
  await assert.rejects(() => set(h, "send", false), (e) => codeOf(e) === "permission.role_lacks_permission");
  assert.equal(await freed(h), false);
});

/** a member: may use the Space, is no admin */
const member = () => agents(harness({ authorize: (who) => who.id === alice.id }));
const rulesOf = async (h: Harness): Promise<unknown> => (await h.call("gate.rules.list", { scope: "agent" }, alice as never)).rules;
const by = (h: Harness, cap: string, input: unknown, who: unknown) => h.call(cap, input, who as never);

test("a member cannot loosen the rule an admin wrote for an agent", async () => {
  const h = member();
  await by(h, "gate.rules.set", { act: "post", scope: "space", mode: "allow" }, alice);
  await by(h, "gate.rules.set", { act: "post", scope: "agent", agentId: bot.id, mode: "hold", approvers: "owner" }, alice);
  const before = await rulesOf(h);
  const line = (await by(h, "gate.agent_lines.get", { agentId: bot.id }, sana)).lines.find((l: { act: string }) => l.act === "post");
  assert.ok(line.locked);
  await assert.rejects(() => set(h, "post", false, sana), (e) => codeOf(e) === "validation.precondition_failed");
  assert.deepEqual(await rulesOf(h), before);
});

test("a rule with its own approvers is not one press to drop, for an admin either", async () => {
  const h = admin();
  await by(h, "gate.rules.set", { act: "post", scope: "space", mode: "allow" }, alice);
  await by(h, "gate.rules.set", { act: "post", scope: "agent", agentId: bot.id, mode: "hold", approvers: "owner" }, alice);
  assert.ok((await lines(h))["post"]!.locked);
  await assert.rejects(() => set(h, "post", false), (e) => codeOf(e) === "validation.precondition_failed");
});

test("a member asking first writes no rule that everyone using the agent gets", async () => {
  const h = member();
  await by(h, "gate.rules.set", { act: "post", scope: "space", mode: "allow" }, alice);
  await assert.rejects(() => set(h, "post", true, sana), (e) => codeOf(e) === "validation.precondition_failed");
  assert.deepEqual(await rulesOf(h), []);
});

test("a line that asks says who is still let through, and asking first takes that back", async () => {
  const h = member();
  await by(h, "gate.allow.set", { act: "send", agentId: bot.id, target: "lee@acme.test", recipient: true }, alice);
  const before = (await lines(h))["send"]!;
  assert.equal(before.asks, true);
  assert.match(before.still!, /lee@acme\.test/);
  assert.equal(await freed(h), true);
  await set(h, "send", true);
  assert.equal(await freed(h), false);
  assert.equal((await lines(h))["send"]!.still, undefined);
});

test("asking first leaves a chat where every agent is let through, and the line says so", async () => {
  const h = admin();
  await by(h, "gate.allow.set", { act: "send", threadId: "thr_chat", target: "*" }, alice);
  await set(h, "send", true);
  assert.equal(await freed(h), true);
  assert.match((await lines(h))["send"]!.still!, /every agent/);
});

test("it does not show a member a switch that would only refuse them", async () => {
  const h = member();
  const got = (await by(h, "gate.agent_lines.get", { agentId: bot.id }, sana)) as { lines: { act: string; asks: boolean; locked?: string }[] };
  const l = Object.fromEntries(got.lines.map((x) => [x.act, x]));
  assert.equal(l.send!.asks, true);
  assert.equal(l.send!.locked, "An admin allows this.");
  assert.equal((await lines(admin())).send!.locked, undefined);
});

test("an agent the person cannot see, or that does not exist, has no lines to read or move", async () => {
  const h = admin();
  const gone = { agentId: "agt_nothere" };
  await assert.rejects(() => h.call("gate.agent_lines.get", gone, alice as never), (e) => codeOf(e) === "validation.not_found");
  await assert.rejects(() => h.call("gate.agent_lines.set", { ...gone, act: "send", asks: false }, alice as never), (e) => codeOf(e) === "validation.not_found");
  assert.deepEqual(await rulesOf(h), []);
});
