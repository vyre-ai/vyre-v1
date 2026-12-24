// The Gate wrapper's rule for the host's own follow-ups (lane r42-email-in): mail.delivery.retry is refused to anyone but the host service BEFORE the Gate is asked (an agent's call
// would otherwise be parked as an approval task), the host's own scheduled call is not asked again, and every other call is the inner hook's answer.
import test from "node:test";
import assert from "node:assert/strict";
import { HostError } from "../routes/errors.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { CtxSeed, GateHook } from "../invoke.ts";
import { withGateNesting } from "./gate-nesting.ts";

const retry = { name: "mail.delivery.retry", gate: { act: "send" } } as unknown as CapabilityDef;
const send = { name: "mail.send", gate: { act: "send" } } as unknown as CapabilityDef;
const asked: string[] = [];
const inner: GateHook = {
  applies: (c) => {
    asked.push(c.name);
    return { act: "send" };
  },
  park: async () => ({ taskId: "tsk_x", holdId: "hld_x" }) as never,
  verify: async () => true as never,
};
const hook = withGateNesting(inner);
const seed = (o: Partial<CtxSeed>): CtxSeed =>
  ({ space: "spc_1", principal: { kind: "person", id: "usr_a" }, ...o }) as CtxSeed;

test("a person, an agent, an actor or another service calling the retry is refused and the Gate is never asked", async () => {
  for (const principal of [
    { kind: "person", id: "usr_a" },
    { kind: "agent", id: "agt_a" },
    { kind: "actor", id: "act_a" },
    { kind: "service", id: "svc_flow" },
  ] as const) {
    asked.length = 0;
    await assert.rejects(
      async () => hook.applies(retry, {}, seed({ principal })),
      (e) => e instanceof HostError && e.error.code === "permission.no_grant",
    );
    assert.deepEqual(asked, [], "no hold, so no approval task");
  }
});

test("the host's own scheduled retry passes without a question; the host calling it any other way, or another capability, is the inner hook's", async () => {
  asked.length = 0;
  assert.equal(
    await hook.applies(
      retry,
      {},
      seed({ principal: { kind: "service", id: "svc_host" }, preAuth: true, origin: "schedule" }),
    ),
    null,
  );
  assert.deepEqual(asked, []);
  assert.deepEqual(await hook.applies(retry, {}, seed({ principal: { kind: "service", id: "svc_host" } })), {
    act: "send",
  });
  assert.deepEqual(await hook.applies(send, {}, seed({ principal: { kind: "agent", id: "agt_a" } })), { act: "send" });
  assert.deepEqual(asked, ["mail.delivery.retry", "mail.send"]);
});

test("the inner hook still marks a chat before outside words come in, and its failure is passed on (kernel law 6)", async () => {
  const read = { name: "mail.message.get" } as unknown as CapabilityDef;
  const wrapped = withGateNesting({
    ...inner,
    beforeOutside: async (c) => {
      throw new Error(`not marked: ${c.name}`);
    },
  });
  await assert.rejects(async () => wrapped.beforeOutside!(read, {}, seed({})), /not marked: mail\.message\.get/);
});

// Making or changing a webhook is where the yes is given (held for an agent). The host then delivers each event by itself, from its consumer (origin hook) and its retry schedule. Held there, no delivery ever left.
const delivery = { name: "webhooks.send_delivery", gate: { act: "send" } } as unknown as CapabilityDef;
const host = { kind: "service", id: "svc_host" } as const;

test("the host's own webhook delivery and its scheduled retry are not asked again", async () => {
  for (const origin of ["hook", "schedule"] as const) {
    asked.length = 0;
    assert.equal(await hook.applies(delivery, {}, seed({ principal: host, preAuth: true, origin })), null);
    assert.deepEqual(asked, []);
  }
});

test("the host carrying someone's request or a step, is still the Gate's question", async () => {
  for (const o of [
    { principal: host, origin: "hook" },
    { principal: host, preAuth: true, origin: "gate" },
    { principal: host, preAuth: true, origin: "hook", forwarded: true },
    { principal: host, preAuth: true, origin: "hook", step: { automationId: "aut_a" } },
  ] as unknown as Partial<CtxSeed>[]) {
    asked.length = 0;
    assert.deepEqual(await hook.applies(delivery, {}, seed(o)), { act: "send" }, JSON.stringify(o));
    assert.deepEqual(asked, ["webhooks.send_delivery"]);
  }
});

test("the delivery exception covers the delivery and nothing else, and nobody but the server is even asked about a delivery", async () => {
  asked.length = 0;
  const same = seed({ principal: host, preAuth: true, origin: "hook" });
  assert.deepEqual(await hook.applies(send, {}, same), { act: "send" });
  assert.deepEqual(asked, ["mail.send"]);
  asked.length = 0;
  for (const principal of [{ kind: "person", id: "usr_a" }, { kind: "agent", id: "agt_a" }] as const) {
    await assert.rejects(
      async () => hook.applies(delivery, {}, seed({ principal })),
      (e) => e instanceof HostError && e.error.code === "permission.no_grant",
    );
  }
  assert.deepEqual(asked, [], "no hold, so no approval task");
});

// The retry calls mail.send inside it. That send is covered only if the Gate says the retry was settled; left out, the send was held and a soft bounce was never retried.
test("the host's own scheduled retry settles its act, so the send inside it is not held; nothing else gains that", async () => {
  const gate = withGateNesting({ ...inner, whenApplied: () => false });
  const input = { messageId: "eml_a" };
  assert.equal(gate.whenApplied!(input), false, "not before the Gate was asked");
  await gate.applies(retry, input, seed({ principal: host, preAuth: true, origin: "schedule" }));
  assert.equal(gate.whenApplied!(input), true);
  assert.equal(gate.whenApplied!({ messageId: "eml_a" }), false, "another call with the same words");
  const byHand = { messageId: "eml_b" };
  await gate.applies(retry, byHand, seed({ principal: host, preAuth: true, origin: "gate" }));
  assert.equal(gate.whenApplied!(byHand), false);
});
