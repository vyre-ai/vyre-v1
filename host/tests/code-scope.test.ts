// Scope `code` can never be freed for an agent: no rule of any scope, and not *, covers installing a plugin, a hook or an MCP server; and the licence hook is asked first.
import test from "node:test";
import assert from "node:assert/strict";
import { createGateHook, isCodeScope } from "../src/daemon/gate-hook.ts";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string, scope: string): CapabilityDef =>
  ({ v: 1, name, effects: "write", gate: { act: "authority", scope, when: "gate.by_actor(input)" } }) as unknown as CapabilityDef;
const agent: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_p", thread: "thr_1" };

test("an agent with a rule that frees everything is still held on installing code, and not on another scope", async () => {
  const asked: string[] = [];
  const h = createGateHook({
    call: async (c: string) => (asked.push(c), c === "gate.grants.take" ? { granted: true } : { hold: true }),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  assert.equal(isCodeScope(cap("plugins.install", "code")), true);
  assert.equal(await h.allowed!(cap("plugins.install", "code"), { id: "x" }, agent), false);
  assert.deepEqual(asked, [], "the rules were not asked");
  assert.equal(await h.allowed!(cap("agents.update", "agents"), { id: "x" }, agent), true);
});

function door(license?: (c: { cap: string; effects: string; caller: string; callerId: string; step: boolean }) => void) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const calls: string[] = [];
  const invoke = createInvoke({
    caps: indexCapabilities([{ v: 1, name: "things.read", summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] } as unknown as CapabilityDef]),
    validateInput: () => (calls.push("validate"), []),
    authorize: (req: never) => authorize(s, req),
    handler: () => () => (calls.push("handler"), { ok: true }),
    commit: async () => [],
    now: () => 1_000,
    ...(license ? { license: { gate: (c: never) => (calls.push("license"), license(c)) } } : {}),
  } as never);
  return { invoke, calls };
}

test("the licence hook is asked before validation with the capability, its effects, the caller and who it is, whether it is a step, and what was asked", async () => {
  const seen: unknown[] = [];
  const d = door((c) => void seen.push(c));
  await d.invoke("things.read", { of: "one" }, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } });
  assert.deepEqual(seen, [{ cap: "things.read", effects: "read", caller: "person", callerId: "usr_dana", step: false, input: { of: "one" } }]);
  assert.deepEqual(d.calls.slice(0, 2), ["license", "validate"]);
});

test("a licence that refuses stops the call before anything else; no hook means no rule", async () => {
  const d = door(() => {
    throw Object.assign(new Error("no licence"), { code: "x" });
  });
  await assert.rejects(d.invoke("things.read", {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } }));
  assert.deepEqual(d.calls, ["license"]);
  const free = door();
  assert.equal((await free.invoke("things.read", {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } })).status, "ok");
});

test("a saved key in a command is asked every time: no Always rule, no earlier grant, no rule that frees everything", async () => {
  const asked: string[] = [];
  const h = createGateHook({
    call: async (c: string) => (asked.push(c), c === "gate.grants.take" ? { granted: true } : { hold: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  const key = cap("terminal.key.allow", "keys");
  // held in every mode: the door makes that a question in Auto and a refusal in Never ask
  for (const chatMode of [undefined, "ask", "auto", "never"] as const)
    assert.deepEqual(await h.applies(key, { command: "x" }, { ...agent, ...(chatMode ? { chatMode } : {}) }), { act: "authority" }, chatMode ?? "no chat");
  assert.equal(await h.allowed!(key, { command: "x" }, agent), false);
  assert.deepEqual(asked, [], "the rules were not asked");
  assert.equal(await h.applies(cap("agents.update", "agents"), { id: "x" }, agent), null, "another scope still follows the rules");
});
