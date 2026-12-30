// One matter, one agent (ticket 630): what the door does with each answer, in a chat that asks and in one on Never ask.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";

function rig(answer: "ok" | "asks" | "taken") {
  let mode = "auto";
  const ran: string[] = [];
  const parked: string[] = [];
  const gate = {
    applies: () => null,
    fromAutomationContent: async () => false,
    verify: () => false,
    park: async () => (parked.push("card"), { taskId: "tsk_1" }),
    left: async () => undefined,
    mode: () => mode,
    allowed: async () => true,
    matter: {
      take: async (_c: string, _i: unknown, _s: unknown, o: { peek?: boolean }) => ({ result: answer, ...(answer === "ok" ? {} : { words: "Someone else here wrote." }), ...(o.peek ? {} : { attempt: "a" }) }),
      settle: async () => undefined,
    },
  };
  const cap = { name: "mail.send", v: 1, effects: "write", level: "use", permission: null, emits: [], risk: "low", audit: "none", idempotency: "none", resource: { type: "space" }, input: { type: "object" } };
  const deps = {
    caps: indexCapabilities([cap as never]),
    audit: async () => undefined,
    validateInput: () => [],
    authorize: () => ({ effect: "allow", reason: "ok", steps: [], scope: undefined, obligations: [], decisionId: "dec_1" }),
    handler: () => async () => (ran.push("ran"), { ok: true }),
    commit: async (b: { events: unknown[] }) => b.events,
    gate,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  };
  const invoke = createInvoke(deps as never);
  const send = (chatMode: "auto" | "never") =>
    ((mode = chatMode), invoke("mail.send", {}, { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_a", thread: "thr_1", chatMode, askable: true } as never).then(
      (x) => (x as { status: string }).status,
      (e: { error?: { message?: string } }) => e.error?.message ?? String(e),
    ));
  return { send, ran, parked };
}

test("somebody else wrote lately: a person is asked, and nothing leaves before that", async () => {
  const r = rig("asks");
  assert.equal(await r.send("auto"), "held");
  assert.deepEqual([r.ran.length, r.parked.length], [0, 1]);
});

test("on Never ask there is nobody to ask, so it is refused with the reason", async () => {
  const r = rig("asks");
  assert.match(await r.send("never"), /Someone else here wrote\./);
  assert.deepEqual([r.ran.length, r.parked.length], [0, 0]);
});

test("somebody else holds it: refused in both kinds of chat", async () => {
  for (const mode of ["auto", "never"] as const) {
    const r = rig("taken");
    assert.match(await r.send(mode), /Someone else here wrote\./);
    assert.deepEqual([r.ran.length, r.parked.length], [0, 0]);
  }
});

test("nobody else: it goes", async () => {
  const r = rig("ok");
  await r.send("auto");
  assert.equal(r.ran.length, 1);
});

test("another agent wrote between the first look and the card: the card says so", async () => {
  const seen: unknown[] = [];
  const gate = {
    applies: () => ({ act: "send_outside" }),
    fromAutomationContent: async () => false,
    verify: () => false,
    park: async (p: unknown) => (seen.push(p), { taskId: "tsk_1" }),
    left: async () => undefined,
    mode: () => "auto",
    allowed: async () => true,
    matter: {
      // nothing at the first look, somebody there by the time the card is made
      take: async (_c: string, _i: unknown, _s: unknown, o: { peek?: boolean }) => (o.peek ? { result: "ok" } : { result: "ok", attempt: "a", words: "Someone else here wrote." }),
      settle: async () => undefined,
    },
  };
  const cap = { name: "mail.send", v: 1, effects: "write", level: "use", permission: null, emits: [], risk: "low", audit: "none", idempotency: "none", resource: { type: "space" }, input: { type: "object" }, gate: { act: "send_outside" } };
  const invoke = createInvoke({
    caps: indexCapabilities([cap as never]),
    audit: async () => undefined,
    validateInput: () => [],
    authorize: () => ({ effect: "allow", reason: "ok", steps: [], scope: undefined, obligations: [], decisionId: "dec_1" }),
    handler: () => async () => ({ ok: true }),
    commit: async (b: { events: unknown[] }) => b.events,
    gate,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as never);
  await invoke("mail.send", {}, { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_a", thread: "thr_1", chatMode: "auto", askable: true } as never);
  assert.match(JSON.stringify(seen), /Someone else here wrote\./);
});

