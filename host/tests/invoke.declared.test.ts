// The front door takes off what an action does not declare before anything looks at the call: every check, the question to a person and the action itself see the same call.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, indexCapabilities, type InvokeDeps } from "../src/invoke.ts";
import { withoutUndeclared } from "../src/daemon/declared-input.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const seed = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana", origin: "http" } as never;
const cap = {
  name: "demo.move",
  v: 1,
  module: "demo",
  title: "Move",
  description: "x",
  input: { type: "object", properties: { id: { type: "string" }, to: { type: "object", properties: { folder: { type: "string" } } } }, required: ["id"] },
  output: { type: "object" },
  effects: "write",
  permission: "demo.move",
  risk: "low",
  idempotency: "natural",
  gate: { act: "approve", when: "demo.asks(input)" },
  resource: { type: "space" },
  level: "view",
  emits: [],
  errors: [],
  surfaces: {},
  examples: [],
} as unknown as CapabilityDef;

function door(more: Partial<InvokeDeps> = {}) {
  const seen: Record<string, unknown> = {};
  const invoke = createInvoke({
    caps: indexCapabilities([cap]),
    validateInput: (_c, _v, input) => ((seen["checked"] = input), (input as { id?: unknown }).id === undefined ? ["/id: required"] : []),
    declared: (c, input) => withoutUndeclared(input, c.input),
    personal: { gate: (_c: string, _t: string, a: { input: unknown }) => void (seen["personal"] = a.input) } as never,
    authorize: () => ({ effect: "allow", reason: "test", obligations: [], decisionId: "dec_1" }) as never,
    handler: () => (_ctx: unknown, input: unknown) => ((seen["action"] = input), {}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    gate: {
      applies: async (_c: unknown, input: unknown) => ((seen["question"] = input), null),
      verify: (token: string, a: { input: unknown }) => token === "yes" && (a.input as { back?: unknown }).back === true,
    } as never,
    ...more,
  });
  return { invoke, seen };
}

test("the question, the checks and the action all get the call without the details the action does not declare", async () => {
  const { invoke, seen } = door();
  const r = await invoke("demo.move", { id: "x", back: true, to: { folder: "f", fileId: "y" }, idempotencyKey: "k" }, seed);
  assert.equal(r.status, "ok");
  const plain = { id: "x", to: { folder: "f" }, idempotencyKey: "k" };
  assert.deepEqual(seen["personal"], plain);
  assert.deepEqual(seen["question"], plain);
  assert.deepEqual(seen["action"], plain);
});

test("a call with nothing extra goes through as it came", async () => {
  const { invoke, seen } = door();
  const input = { id: "x", to: { folder: "f" }, idempotencyKey: "k" };
  await invoke("demo.move", input, seed);
  assert.equal(seen["action"], input);
});

test("a call that is wrong is still told so about what was sent", async () => {
  const { invoke, seen } = door();
  await assert.rejects(invoke("demo.move", { ident: "x" }, seed));
  assert.deepEqual(seen["checked"], { ident: "x" });
});

test("what a person already said yes to runs as they saw it; a yes that is not one changes nothing", async () => {
  const input = { id: "x", back: true };
  const good = door();
  await good.invoke("demo.move", input, { ...(seed as object), approval: "yes" } as never);
  assert.deepEqual(good.seen["action"], input, "a card made before this rule can still be answered");
  const bad = door();
  await bad.invoke("demo.move", input, { ...(seed as object), approval: "no" } as never);
  assert.deepEqual(bad.seen["question"], { id: "x" });
  assert.deepEqual(bad.seen["action"], { id: "x" });
});

test("only a call the server makes purely for itself keeps the detail; one that carries anybody or anything does not", async () => {
  const told: string[][] = [];
  const own: boolean[] = [];
  const { invoke, seen } = door({
    declared: (c, input, mine) => {
      const kept = withoutUndeclared(input, c.input, undefined, (f) => told.push(f));
      own.push(mine);
      return mine ? input : kept;
    },
  });
  const server = { space: "spc_1", principal: { kind: "service", id: "svc_host" } };
  await invoke("demo.move", { id: "x", back: true }, server as never);
  assert.deepEqual(seen["action"], { id: "x", back: true });
  assert.deepEqual(told, [["back"]], "it is told all the same");
  const others: object[] = [
    ...["svc_form_1", "svc_site_1", `svc_${"a".repeat(32)}`, "svc_unknown"].map((id) => ({ principal: { kind: "service", id } })),
    ...["person", "agent", "actor"].map((kind) => ({ principal: { kind, id: "svc_host" } })),
    ...["actingFor", "forAgent", "thread", "from", "run", "outside", "sessionId", "device", "callerCap", "laterYes"].map((k) => ({ [k]: "x" })),
    { depth: 1 },
    { forwarded: true },
    { step: { automationId: "aut_1", nodeId: "n", defHash: "h" } },
    { turn: { kind: "message" } },
  ];
  for (const more of others) {
    own.length = 0;
    // a later check may refuse some of these callers; what counts is what the server decided about the detail before that
    await Promise.allSettled([invoke("demo.move", { id: "x", back: true }, { ...server, ...more } as never)]);
    assert.equal(own[0], false, JSON.stringify(more));
  }
});
