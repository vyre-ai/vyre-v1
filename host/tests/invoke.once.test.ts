// The mark that says "the same act, tried again" reaches only the call a step makes itself, and comes back with a call somebody said yes to.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({
    v: 1, name, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null,
    level: "view", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [],
  }) as unknown as CapabilityDef;

function world(first: string, opts: unknown) {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const seen: Record<string, unknown> = {};
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap(first), cap("mail.send"), cap("mail.deeper")]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) => async (ctx) => {
      seen[name] = (ctx as { once?: string }).once ?? null;
      if (name === first) await ctx.call("mail.send" as never, {}, opts as never);
      if (name === "mail.send") await ctx.call("mail.deeper" as never, {});
      return {};
    },
    gate: {
      applies: () => null,
      park: async () => ({ taskId: "tsk_1" }),
      verify: () => true,
      resume: async () => ({ principal: { kind: "person", id: "usr_dana" }, once: "run_a:mail" }),
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
  };
  return { seen, go: () => createInvoke(deps)(first, {}, { space: "spc_1", principal: { kind: "person", id: "usr_dana" } }) };
}

test("the call a step makes has the step's mark, and what that call calls has none", async () => {
  const w = world("steps.run", { step: { automationId: "aut_1", nodeId: "mail", defHash: "h", once: "run_a:mail" } });
  await w.go();
  assert.deepEqual(w.seen, { "steps.run": null, "mail.send": "run_a:mail", "mail.deeper": null });
});

test("a held call that got its yes has the mark of the step that asked", async () => {
  const w = world("gate.release", { approvalToken: "t", onBehalfOf: "usr_dana" });
  await w.go();
  assert.deepEqual(w.seen, { "gate.release": null, "mail.send": "run_a:mail", "mail.deeper": null });
});
