// A call that would still be refused after the yes brings no card: the check that decides at the press is asked first, and the agent reads why.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const write = {
  v: 1,
  name: "example.write",
  summary: "s",
  input: { type: "object" },
  output: { type: "object" },
  errors: [],
  resource: { type: "space" },
  permission: null,
  level: "view",
  risk: "high",
  effects: "external",
  gate: { act: "approve" },
  emits: [],
  idempotency: "natural",
  surfaces: {},
  examples: [],
} as unknown as CapabilityDef;

function door(shut: boolean): { call: () => Promise<{ status: string }>; asked: string[] } {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_code", kind: "agent", status: "active", name: "Code" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_code"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const asked: string[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities([write]),
    validateInput: () => [],
    // an access rule that holds the call for a yes, the path a card comes from before the handler is reached
    authorize: (req) => ({ ...authorize(s, req), effect: "hold", obligations: [{ type: "gate", act: "approve" }] }) as unknown as ReturnType<typeof authorize>,
    handler: () => async () => ({}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    sourceGuard: { check: () => (shut ? { key: "crm", reason: "source_needs_edit" } : null) },
    gate: {
      applies: async () => null,
      verify: () => false,
      park: async (a: { cap: CapabilityDef }) => (asked.push(a.cap.name), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const invoke = createInvoke(deps);
  return { call: () => invoke("example.write", {}, { space: "spc_1", principal: { kind: "agent", id: "agt_code" }, actingFor: "usr_dana" }) as Promise<{ status: string }>, asked };
}

test("a change to a connector source that the connector would turn down asks nobody, and says why", async () => {
  const open = door(false);
  await open.call();
  assert.deepEqual(open.asked, ["example.write"], "without the connector in the way this call asks");
  const shut = door(true);
  await assert.rejects(shut.call(), (e: { error?: { code?: string; message?: string; details?: { reason?: string } } }) => {
    assert.equal(e.error?.code, "permission.no_grant");
    assert.equal(e.error?.details?.reason, "source_needs_edit");
    assert.match(e.error?.message ?? "", /source of a connector/);
    return true;
  });
  assert.deepEqual(shut.asked, [], "no card for a yes that could not work");
});
