// Scope `code` in the rules (pass 7): no rule names it, and a rule for everything does not cover it; `system` is an ordinary scope.
import test from "node:test";
import assert from "node:assert/strict";
import { inChatHarness as harness, codeOf } from "../fixtures/db.ts";
import { alice, bot } from "../fixtures/seed.ts";

type Out = { granted?: boolean; rule: { act?: string; broad?: boolean } };
const callOn = (h: ReturnType<typeof harness>, cap: string, input: unknown, who: unknown): Promise<Out> =>
  (h as unknown as { call(cap: string, input: unknown, who: unknown): Promise<Out> }).call(cap, input, who);

const gate = { id: alice.id, kind: "person" as const, origin: "gate", depth: 0 };
const take = (h: ReturnType<typeof harness>, scope: string, cap: string) =>
  callOn(h, "gate.grants.take", { act: "authority", targets: [], always: { person: alice.id, agentId: bot.id, threads: ["thr_chat"], cap, scope } }, gate);
const allow = (h: ReturnType<typeof harness>, target: string) =>
  callOn(h, "gate.allow.set", { act: "authority", target, agentId: bot.id, threadId: "thr_chat" }, alice);

test("no rule names the code scope", async () => {
  const h = harness({ authorize: () => true });
  await assert.rejects(allow(h, "scope:code"), (e: unknown) => codeOf(e) === "validation.bad_input");
});

test("a rule for everything does not cover installing code, and does cover the system scope", async () => {
  const h = harness({ authorize: () => true });
  await allow(h, "*");
  assert.equal((await take(h, "code", "plugins.install")).granted, false);
  assert.equal((await take(h, "system", "updates.channel_set")).granted, true);
});

test("a rule for the system scope frees system and nothing else", async () => {
  const h = harness({ authorize: () => true });
  await allow(h, "scope:system");
  assert.equal((await take(h, "system", "updates.channel_set")).granted, true);
  assert.equal((await take(h, "code", "plugins.install")).granted, false);
  assert.equal((await take(h, "keys", "vault.item.put")).granted, false);
});
