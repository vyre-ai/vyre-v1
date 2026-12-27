// An automation an agent starts may do no more than the agent itself: what the agent filled in goes out by the rule of its own chat, not on the standing yes of whoever wrote the automation.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook, moduleWhens } from "../src/daemon/gate-hook.ts";
import { registry } from "../../generated/registry.ts";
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

const agentOnly = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_noah", thread: "thr_job" };
/** Sharing asks when an agent does it and not when a person or a service does. */
function sharing(broken = false) {
  const asked: { principal: { kind: string; id: string }; actingFor?: string; thread?: string; step?: unknown }[] = [];
  const h = createGateHook({
    call: (name: string, i: unknown) => Promise.resolve(name === "gate.effective_rule" ? { hold: (i as { principal: { kind: string } }).principal.kind === "agent" } : { granted: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    mode: () => "auto",
    evaluators: { "files.shares": async (_i: unknown, s: never) => (asked.push(s), broken ? Promise.reject(new Error("down")) : true) },
  } as never);
  return { h, asked };
}
const share = { name: "files.share", v: 1, gate: { act: "authority", scope: "access", when: "files.shares(input)" } } as unknown as CapabilityDef;
const toMia = { fileId: "fil_shut", subject: { kind: "person", id: "usr_mia" }, level: "view" };

test("a step an agent wrote or filled in that gives access asks what the agent itself would be asked", async () => {
  for (const by of [{ wrote: chosen, chosen: undefined }, { wrote: undefined, chosen }]) {
    const { h, asked } = sharing();
    assert.deepEqual(await h.applies(share, toMia, seed({ ...by })), { act: "authority" });
    assert.ok(asked.some((s) => s.principal.id === agentOnly.principal.id && s.actingFor === agentOnly.actingFor && s.thread === agentOnly.thread && s.step === undefined), "judged as the agent, in its chat");
  }
});

test("a step a person wrote that gives access goes on as before, and so does one that gives none", async () => {
  assert.equal(await sharing().h.applies(share, toMia, seed({ wrote: undefined, chosen: undefined })), null);
  const hide = { ...share, name: "access.unshare" } as CapabilityDef;
  assert.equal(await sharing().h.applies(hide, toMia, seed({ wrote: chosen, chosen: undefined })), null);
});

test("when it can not be checked, the step asks", async () => {
  assert.deepEqual(await sharing(true).h.applies(share, toMia, seed({ wrote: chosen, chosen: undefined })), { act: "authority" });
});

/** The web step that only reads, with the real condition. */
function webRead(granted: boolean) {
  const taken: unknown[] = [];
  const h = createGateHook({
    call: (name: string, i: unknown) => (name === "gate.grants.take" && taken.push(i), Promise.resolve(name === "gate.effective_rule" ? { hold: false } : { granted })),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    evaluators: moduleWhens(new Map(), () => null, async () => null),
  } as never);
  return { h, taken };
}
const get = registry.capabilities.find((c) => c.name === "automations.http_read") as unknown as CapabilityDef;
const page = { method: "GET", url: "https://api.acme.test/yes" };

test("a web step an agent wrote or filled in waits before it opens an address, also a fixed one", async () => {
  for (const by of [{ wrote: chosen, chosen: undefined }, { wrote: undefined, chosen }])
    assert.deepEqual(await webRead(false).h.applies(get, page, seed({ ...by })), { act: "send" });
});

test("the yes a person gave with Turn on is looked for by the host the step names", async () => {
  const { h, taken } = webRead(true);
  assert.equal(await h.applies(get, page, seed({ wrote: chosen, chosen: undefined })), null);
  assert.deepEqual((taken[0] as { targets: unknown }).targets, ["api.acme.test"]);
});

test("a web step a person wrote opens its address as before", async () => {
  const { h, taken } = webRead(false);
  assert.equal(await h.applies(get, page, seed({ wrote: undefined, chosen: undefined })), null);
  assert.deepEqual(taken, []);
});

test("the Gate is never told who typed the words: a person said yes to them, and that yes stands", async () => {
  const seen: unknown[] = [];
  const h = createGateHook({
    call: (name, i) => (seen.push(i), Promise.resolve(name === "gate.effective_rule" ? { hold: false, adminRule: false } : { granted: true })),
    unseal: () => new Uint8Array(),
    now: () => 0,
    hold: () => null,
    threads: (id) => [id],
    mode: () => undefined,
  });
  assert.equal(await h.applies(mail, to, seed({ chosen: undefined, typedBy: "agt_a" })), null);
  assert.ok(seen.some((i) => (i as { step?: unknown }).step !== undefined), "the Gate was asked about the step");
  assert.doesNotMatch(JSON.stringify(seen), /typedBy|agt_a/);
});
