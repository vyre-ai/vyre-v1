// The one call the door does not judge: the host's own envelope for a step of a shared automation. Each test loosens nothing and tries one way around it.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createIdempotency } from "../../kernel/src/idempotency/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { HostError } from "../src/routes/errors.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const STEP = "host.hook.call.steps-core.run_step";
const cap = (name: string): CapabilityDef =>
  ({ name, v: 1, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "record", id: "/id" }, permission: "records.edit", level: "edit", risk: "low", effects: "write", emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

const auto = { kind: "service", id: "svc_" + "a".repeat(32) } as const;
const envelope = (o: Partial<CtxSeed> = {}): CtxSeed => ({ space: "spc_1", principal: auto, origin: "hook", ...o });

function rig() {
  const snap = new AccessSnapshot();
  snap.putPrincipal({ id: "usr_eve", kind: "person", status: "active", name: "Eve" });
  snap.putPrincipal({ id: auto.id, kind: "svc", owner: "usr_eve", status: "active", name: "Automation" });
  snap.putPrincipal({ id: "app_other", kind: "svc", owner: "usr_eve", status: "active", name: "Other" });
  snap.putResource({ id: "rec_1", type: "record", parent_id: null, label: 0, owner_id: null, holds: 0 });
  const ran: string[] = [];
  const idem = createIdempotency({ get: () => null, put: () => {} });
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap(STEP), cap("host.hook.call.steps-core.other"), cap("records.edit_one")]),
    validateInput: () => [],
    authorize: (req) => authorize(snap, req),
    handler: (name) => async (ctx, input) => {
      ran.push(name);
      if ((input as { then?: boolean }).then) await ctx.call("records.edit_one", { id: "rec_1" });
      return {};
    },
    commit: async () => [],
    audit: () => {},
    publish: () => {},
    idem,
    rate: createRateLimiter(),
    onSpan: () => {},
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  return { invoke: createInvoke(deps), ran };
}

const refused = async (name: string, seed: CtxSeed): Promise<void> => {
  const r = rig();
  await assert.rejects(r.invoke(name, { id: "rec_1" }, seed), (e) => e instanceof HostError && e.error.code.startsWith("permission."));
  assert.deepEqual(r.ran, []);
};

test("the envelope of a shared automation step runs although the automation holds nothing", async () => {
  const r = rig();
  await r.invoke(STEP, { id: "rec_1" }, envelope());
  assert.deepEqual(r.ran, [STEP]);
});

test("another hook under the same automation is judged", () => refused("host.hook.call.steps-core.other", envelope()));
test("a call that is not from a hook is judged", () => refused(STEP, { space: "spc_1", principal: auto }));
test("the envelope inside another call is judged", () => refused(STEP, envelope({ depth: 1 })));
test("a person cannot call the envelope", () => refused(STEP, envelope({ principal: { kind: "person", id: "usr_eve" } })));
test("a person whose id looks like an automation is judged", () => refused(STEP, envelope({ principal: { kind: "person", id: auto.id } })));
test("a service that is not an automation is judged", () => refused(STEP, envelope({ principal: { kind: "service", id: "app_other" } })));

test("what the step calls is judged under the automation", async () => {
  const r = rig();
  await assert.rejects(r.invoke(STEP, { id: "rec_1", then: true }, envelope()), (e) => e instanceof HostError && e.error.code.startsWith("permission."));
  assert.deepEqual(r.ran, [STEP]);
});
