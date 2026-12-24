// Gate rules match on act plus scope (pass 6): a person's rule for one scope of authority frees only that scope, a rule for the whole is shown as broad, and an agent can never set a rule.
import test from "node:test";
import assert from "node:assert/strict";
import { inChatHarness as harness, codeOf } from "../fixtures/db.ts";
import { alice, bot } from "../fixtures/seed.ts";

type Out = { granted?: boolean; rule: { act?: string; broad?: boolean } };
const callOn = (h: ReturnType<typeof harness>, cap: string, input: unknown, who: unknown): Promise<Out> =>
  (h as unknown as { call(cap: string, input: unknown, who: unknown): Promise<Out> }).call(cap, input, who);

const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
const take = (h: ReturnType<typeof harness>, scope: string | undefined, cap = "agents.update") =>
  callOn(h, "gate.grants.take", { act: "authority", targets: [], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap, ...(scope ? { scope } : {}) } }, gate);
const allow = (h: ReturnType<typeof harness>, target: string, who: unknown = alice) =>
  callOn(h, "gate.allow.set", { act: "authority", target, agentId: bot.id, threadId: "thr_chat" }, who);

test("a rule for the agents scope frees an agents change and not a keys change", async () => {
  const h = harness({ authorize: () => true });
  const made = await allow(h, "scope:agents");
  assert.equal(made.rule.broad, undefined, "a rule for one scope is not shown as broad");
  assert.equal((await take(h, "agents")).granted, true);
  assert.equal((await take(h, "keys", "vault.item.put")).granted, false);
  assert.equal((await take(h, "access", "access.groups.delete")).granted, false);
});

test("a rule for the whole of authority frees every scope and is shown as broad", async () => {
  const h = harness({ authorize: () => true });
  const made = await allow(h, "*");
  assert.equal(made.rule.broad, true);
  for (const s of ["agents", "keys", "rules", "money"]) assert.equal((await take(h, s)).granted, true, s);
});

test("a rule names a known scope or all of them", async () => {
  const h = harness({ authorize: () => true });
  await assert.rejects(allow(h, "scope:everything"), (e: unknown) => codeOf(e) === "validation.bad_input");
  await assert.rejects(allow(h, "vault.item.put"), (e: unknown) => codeOf(e) === "validation.bad_input");
});

test("an agent can never set a rule for any scope", async () => {
  const h = harness({ authorize: () => true });
  for (const target of ["scope:agents", "scope:rules", "*"])
    await assert.rejects(allow(h, target, { id: bot.id, kind: "agent" as const }), (e: unknown) => codeOf(e) === "permission.role_lacks_permission", target);
  assert.equal((await take(h, "agents")).granted, false);
});

test("with no rule nothing is freed", async () => {
  const h = harness({ authorize: () => true });
  assert.equal((await take(h, "agents")).granted, false);
});
