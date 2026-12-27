// A key use held for a person's approval: the lookup says so with the Gate task that decides it; once the person approves, the answer the Gate got is kept for the turn that waits, which is let through once without
// asking the Gate again.
import test from "node:test";
import assert from "node:assert/strict";
import { createEngineSessionHost } from "../src/seams/engine-session.ts";

const who = { agentId: "agt_a", asker: "usr_dana", where: "host" as const, account: true, threadId: "thr_one" };

function rig() {
  const calls: string[] = [];
  // the Space AI key is Restricted, so vault.use refuses a member; providers.space_key.use is the way in, and it is the call a person's rule can hold
  let gate = "held";
  let secret = 0;
  const host = createEngineSessionHost({
    invoke: (async (cap: string) => {
      calls.push(cap);
      if (cap === "vault.use") return { status: "denied" };
      return gate === "held" ? ((gate = "ok"), { status: "held", taskId: "tsk_hold" }) : { status: "ok", output: { itemId: "vit_1" } };
    }) as never,
    vault: { secret: async () => `sk-test-${++secret}`, signRs256: async () => "" } as never,
    space: "spc_test",
    now: () => 1_000,
  });
  return { host, calls };
}

test("a held key use says which task decides it, and after the approval the waiting turn is let through once without asking again", async () => {
  const { host, calls } = rig();
  const first = await host.source.lookup("#space_key.api_key", who);
  assert.deepEqual(first, { kind: "denied", reason: "needs_approval", taskId: "tsk_hold" });
  assert.deepEqual(calls, ["vault.use", "providers.space_key.use"]);
  assert.equal(host.approveUse?.("tsk_other", { itemId: "vit_1" }), false, "an answer to some other task keeps nothing");
  assert.equal(host.approveUse?.("tsk_hold", { itemId: "vit_1" }), true);
  const second = await host.source.lookup("#space_key.api_key", who);
  assert.equal(second.kind, "value");
  assert.deepEqual(calls, ["vault.use", "providers.space_key.use", "vault.use"], "the Gate was not asked a second time");
  // spent once: the next use goes to the Gate again
  const third = await host.source.lookup("#space_key.api_key", who);
  assert.equal(third.kind, "value");
  assert.deepEqual(calls.filter((c) => c === "providers.space_key.use").length, 2, "the use after that goes to the Gate again");
});

test("an approved answer is kept for the person and agent that asked, not for another", async () => {
  const { host, calls } = rig();
  await host.source.lookup("#space_key.api_key", who);
  host.approveUse?.("tsk_hold", { itemId: "vit_1" });
  await host.source.lookup("#space_key.api_key", { ...who, asker: "usr_noah" });
  assert.equal(calls.filter((c) => c === "providers.space_key.use").length, 2, "another person's use is not let through on Dana's approval");
});

test("the pass is for the turn's own account key in the chat it asked in: a tool's fill of the same handle and another chat never spend it", async () => {
  const { host, calls } = rig();
  await host.source.lookup("#space_key.api_key", who);
  host.approveUse?.("tsk_hold", { itemId: "vit_1" });
  const spaceCalls = (): number => calls.filter((c) => c === "providers.space_key.use").length;
  // a tool fill of the same handle (no account flag) goes to the Gate's door as any tool would, and leaves the pass alone
  const { account: _account, ...toolWho } = who;
  const tool = await host.source.lookup("#space_key.api_key", toolWho);
  assert.equal(tool.kind, "denied");
  assert.equal(spaceCalls(), 1, "the tool path never touched the Space key call");
  assert.equal(calls.filter((c) => c === "vault.use").length, 2, "and it asked the Vault itself, with its refusal intact");
  // another chat of the same person and agent is not covered
  await host.source.lookup("#space_key.api_key", { ...who, threadId: "thr_two" });
  assert.equal(spaceCalls(), 2, "the other chat asked the Gate");
  // the turn's own retry in its chat still passes, once
  const retry = await host.source.lookup("#space_key.api_key", who);
  assert.equal(retry.kind, "value");
  assert.equal(spaceCalls(), 2, "the pass was spent without asking again");
});

test("a pass lapses after ten minutes: the retry then asks the Gate again", async () => {
  let t = 1_000;
  const calls: string[] = [];
  const answers: Array<{ status: string; taskId?: string; output?: unknown }> = [{ status: "held", taskId: "tsk_a" }];
  const host = createEngineSessionHost({
    invoke: (async (cap: string) => {
      calls.push(cap);
      return cap === "vault.use" ? { status: "denied" } : (answers.shift() ?? { status: "ok", output: { itemId: "vit_1" } });
    }) as never,
    vault: { secret: async () => "sk-test", signRs256: async () => "" } as never,
    space: "spc_test",
    now: () => t,
  });
  await host.source.lookup("#space_key.api_key", who);
  assert.equal(host.approveUse?.("tsk_a", { itemId: "vit_1" }), true);
  t += 11 * 60_000;
  const late = await host.source.lookup("#space_key.api_key", who);
  assert.equal(late.kind, "value");
  assert.equal(calls.filter((c) => c === "providers.space_key.use").length, 2, "the lapsed pass let nothing through: the Gate was asked");
});

test("only the turn's own account key is said to be a key take: a tool's fill of the same handle is not", async () => {
  const takes: unknown[] = [];
  const host = createEngineSessionHost({
    invoke: (async (cap: string, _input: unknown, opts: { keyTake?: boolean }) => {
      takes.push([cap, opts.keyTake === true]);
      return { status: "ok", output: { itemId: "vit_1" } };
    }) as never,
    vault: { secret: async () => "sk-test", signRs256: async () => "" } as never,
    space: "spc_test",
    now: () => 1_000,
  });
  await host.source.lookup("#space_key.api_key", who);
  const { account: _account, ...toolWho } = who;
  await host.source.lookup("#space_key.api_key", toolWho);
  assert.deepEqual(takes, [["vault.use", true], ["vault.use", false]]);
});
