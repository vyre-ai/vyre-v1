// Approving a hold is a person's act (review D7-2): no rule of any scope, and not the any-target rule, frees an agent to approve a hold it raised. And gate.rules.set is a person's (D7-4).
import test from "node:test";
import assert from "node:assert/strict";
import { inChatHarness as harness, codeOf } from "../fixtures/db.ts";
import { alice, bot } from "../fixtures/seed.ts";

type Out = { granted?: boolean; rule: { act?: string; broad?: boolean } };
const callOn = (h: ReturnType<typeof harness>, cap: string, input: unknown, who: unknown): Promise<Out> =>
  (h as unknown as { call(cap: string, input: unknown, who: unknown): Promise<Out> }).call(cap, input, who);

const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
const take = (h: ReturnType<typeof harness>, cap: string, scope = "rules") =>
  callOn(h, "gate.grants.take", { act: "authority", targets: [], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap, scope } }, gate);
const allow = (h: ReturnType<typeof harness>, target: string) =>
  callOn(h, "gate.allow.set", { act: "authority", target, agentId: bot.id, threadId: "thr_chat" }, alice);

test("a rule for the rules scope, or for everything, never frees approving a hold", async () => {
  const h = harness({ authorize: () => true });
  await allow(h, "scope:rules");
  await allow(h, "*");
  for (const cap of ["tasks.act", "tasks.review", "tasks.decide"]) assert.equal((await take(h, cap)).granted, false, `${cap} is never covered`);
  assert.equal((await take(h, "agents.update", "rules")).granted, true, "the same rules still cover the other rules-scope capabilities");
});

test("gate.rules.set refuses an agent, and a person may", async () => {
  const h = harness({ authorize: () => true });
  const input = { act: "send", scope: "space", mode: "hold" };
  await assert.rejects(callOn(h, "gate.rules.set", input, { id: bot.id, kind: "agent" as const }), (e: unknown) => codeOf(e) === "permission.role_lacks_permission");
  await assert.rejects(callOn(h, "gate.rules.set", input, { id: "act_x", kind: "actor" as const }), (e: unknown) => codeOf(e) === "permission.role_lacks_permission");
  const ok = await callOn(h, "gate.rules.set", input, alice);
  assert.equal(ok.rule.act, "send");
});
