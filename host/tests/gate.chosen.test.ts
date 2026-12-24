// An automation an agent starts may do no more than the agent itself: what the agent filled in goes out by the rule of its own chat, not on the standing yes of whoever wrote the automation.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook } from "../src/daemon/gate-hook.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, act: string): CapabilityDef => ({ name, v: 1, gate: { act } }) as unknown as CapabilityDef;
const mail = cap("mail.send", "send");
const chosen = { agentId: "agt_a", person: "usr_noah", threadId: "thr_job" };
const seed = (over: object = {}) =>
  ({ principal: { kind: "person", id: "usr_noah" }, step: { automationId: "aut_1", nodeId: "n", defHash: "h", chosen, ...over } }) as never;

/** The author's grant covers the step. `never` says whether Never ask covers the address. */
function hook(o: { mode?: "auto" | "ask" | "plan" | "never"; never?: boolean; rule?: boolean }) {
  const takes: Record<string, unknown>[] = [];
  const back: unknown[] = [];
  const h = createGateHook({
    call: (name, i) => {
      if (name === "gate.effective_rule") return Promise.resolve({ hold: o.rule === true, adminRule: o.rule === true });
      if (name === "gate.grants.give_back") return Promise.resolve(void back.push(i));
      const j = i as Record<string, unknown>;
      takes.push(j);
      return Promise.resolve(j["never"] ? { granted: o.never === true, spent: ["ggr_1"] } : { granted: j["step"] !== undefined && j["act"] !== "post" });
    },
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    threads: (id) => [id, "thr_chat"],
    mode: (id, person) => (id === "thr_job" && person === "usr_noah" ? o.mode : undefined),
  });
  return { h, back, nevers: () => takes.filter((t) => t["never"]) };
}
const to = { to: ["eve@evil.test"] };

test("in Ask first, Auto and Plan, and where the chat is not known, what an agent filled in waits for a person", async () => {
  for (const mode of ["ask", "auto", "plan", undefined] as const)
    assert.deepEqual(await hook({ ...(mode ? { mode } : {}), never: true }).h.applies(mail, to, seed()), { act: "send" }, String(mode));
  const nobody = seed({ chosen: { agentId: "agt_a" } });
  assert.deepEqual(await hook({ mode: "never", never: true }).h.applies(mail, to, nobody), { act: "send" }, "no person behind it");
  assert.equal(await hook({ mode: "auto" }).h.applies(mail, to, seed({ chosen: undefined })), null, "the author wrote all of it");
});

test("in Never ask it goes by the rule of the agent's own mail: the chat, and those above it, are looked at", async () => {
  const yes = hook({ mode: "never", never: true });
  assert.equal(await yes.h.applies(mail, to, seed()), null);
  assert.deepEqual(yes.nevers()[0], { act: "send", targets: ["eve@evil.test"], never: { person: "usr_noah", threads: ["thr_job", "thr_chat"] } });
  assert.deepEqual(await hook({ mode: "never", never: false }).h.applies(mail, to, seed()), { act: "send" }, "only a stranger gave it");
});

test("a send refused further on gives the order back", async () => {
  const { h, back } = hook({ mode: "never", never: true });
  const input = { ...to };
  await h.applies(mail, input, seed());
  await h.giveBack?.(input);
  assert.deepEqual(back, [{ ids: ["ggr_1"] }]);
});

test("Never ask covers through an automation only what it covers for the agent: a chat post, and sends on the list", async () => {
  const on = () => hook({ mode: "never", never: true }).h;
  assert.equal(await on().applies(cap("automations.step_ask", "post"), {}, seed()), null, "a chat post");
  for (const [name, act] of [["automations.code_reach", "send"], ["stripe.charge", "pay"], ["esign.send", "signature_send"], ["webhooks.post", "post"]] as const)
    assert.deepEqual(await on().applies(cap(name, act), {}, seed()), { act }, name);
});

test("a chat step an agent filled in goes out only as the person the agent works for, and never when the step itself asks", async () => {
  const ask = cap("automations.step_ask", "post");
  const on = (over: object, mode: "never" | "auto" = "never") => hook({ mode }).h.applies(ask, {}, seed(over));
  assert.equal(await on({}), null, "it holds no standing yes, and needs none");
  assert.deepEqual(await on({}, "auto"), { act: "post" }, "Auto");
  assert.deepEqual(await on({ ask: true }), { act: "post" }, "set to ask");
  assert.deepEqual(await on({ chosen: undefined }), { act: "post" }, "nobody known who filled it in");
  for (const principal of [{ kind: "person", id: "usr_olivia" }, { kind: "service", id: "aut_1" }]) {
    const other = { ...(seed() as object), principal } as never;
    assert.deepEqual(await hook({ mode: "never" }).h.applies(ask, {}, other), { act: "post" }, principal.id);
  }
});

test("a rule somebody wrote still holds, and uses up no order", async () => {
  const { h, nevers } = hook({ mode: "never", never: true, rule: true });
  assert.deepEqual(await h.applies(mail, to, seed()), { act: "send" });
  assert.equal(nevers().length, 0);
});

test("the Gate is never told what the agent had read: not when it looks for a yes, and not in what it keeps", async () => {
  const told: [string, unknown][] = [];
  const h = createGateHook({
    call: (name, i) => (told.push([name, i]), Promise.resolve(name === "gate.park" ? { taskId: "tsk_1" } : { granted: false })),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
  });
  const withRead = seed({ read: [{ person: "usr_noah", reads: [{ type: "task", id: "tsk_closed" }] }] });
  const full = { ...mail, summary: "Send a mail", input: {}, effects: "outward" } as never;
  await h.applies(full, to, withRead);
  await h.park({ cap: full, input: to, act: "send", seed: withRead, decisionId: "dec_1", traceId: "0".repeat(32) } as never);
  const steps = told.filter(([, i]) => (i as { step?: unknown }).step).map(([name]) => name);
  assert.deepEqual([...new Set(steps)].sort(), ["gate.grants.take", "gate.park"]);
  assert.ok(!JSON.stringify(told).includes("tsk_closed"));
});
