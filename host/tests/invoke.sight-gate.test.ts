// A chat closed to the caller reads as one that does not exist (gateway/unseen-ids.ts). One caller skips that: the Gate, asking its own module about the chat an agent works in. Each test takes one half of that limit away.
import test from "node:test";
import assert from "node:assert/strict";
import { createIdempotency } from "../../kernel/src/idempotency/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const CHAT = "thr_" + "c".repeat(32);
const cap = (name: string): CapabilityDef =>
  ({ name, v: 1, summary: "s", input: { type: "object", properties: { threadId: { type: "string" } } }, output: { type: "object" }, errors: [], resource: { type: "record", id: "/id" }, permission: "records.view", level: "view", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

async function saw(name: string, seed: Partial<CtxSeed>): Promise<string> {
  const snap = new AccessSnapshot();
  snap.putRole({ id: "member", clearance: 3, perms: ["records.view"], name: "Member" });
  snap.putPrincipal({ id: "usr_eve", kind: "person", status: "active", name: "Eve" });
  snap.addPrincipalRole({ holder: "usr_eve", role: "member" });
  snap.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_eve", holds: 0 });
  snap.putResource({ id: "rec_1", type: "record", parent_id: null, label: 0, owner_id: "usr_eve", holds: 0 });
  let got = "";
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap(name)]),
    validateInput: () => [],
    authorize: (req) => authorize(snap, req),
    handler: () => async (_ctx, input) => {
      got = (input as { threadId: string }).threadId;
      return {};
    },
    sight: async () => "shut",
    commit: async () => [],
    audit: () => {},
    publish: () => {},
    idem: createIdempotency({ get: () => null, put: () => {} }),
    rate: createRateLimiter(),
    onSpan: () => {},
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  await createInvoke(deps)(name, { id: "rec_1", threadId: CHAT }, { space: "spc_1", principal: { kind: "person", id: "usr_eve" }, ...seed });
  return got;
}

test("the Gate asking its own module about a chat closed to the owner is told which chat", async () => {
  assert.equal(await saw("gate.look", { origin: "gate" }), CHAT);
});

test("anyone else calling a gate action is not told the chat is there", async () => {
  assert.notEqual(await saw("gate.look", {}), CHAT);
});

test("the Gate calling any other action is not told the chat is there", async () => {
  assert.notEqual(await saw("records.look", { origin: "gate" }), CHAT);
});
