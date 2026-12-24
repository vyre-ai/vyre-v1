// The redeem rate limit is per source and per token (review of v2-door, pass 2 N-G): one anonymous caller cannot use up the Space's redeems, and one token cannot be tried from many sources.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

type DoorError = { error?: { code?: string; details?: { cap?: string; reason?: string } } };
import { registry } from "../../generated/registry.ts";

const redeem = {
  v: 1,
  name: "tool.redeem",
  summary: "s",
  input: { type: "object" },
  output: { type: "object" },
  errors: [],
  resource: { type: "space" },
  permission: null,
  level: "view",
  risk: "low",
  effects: "read",
  emits: [],
  idempotency: "natural",
  surfaces: {},
  examples: [],
  caller: "anonymous",
  rate: { n: 3, perSeconds: 60, scope: "principal" },
  rateByInput: { pointer: "/token", n: 2, perSeconds: 60 },
} as unknown as CapabilityDef;

function rig() {
  const s = new AccessSnapshot();
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: null, holds: 0 });
  const invoke = createInvoke({
    caps: indexCapabilities([redeem]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => () => ({ ok: true }),
    commit: async () => [],
    rate: createRateLimiter(),
    now: () => 1_000,
  } as never);
  const from = (id: string): CtxSeed => ({ space: "spc_1", principal: { kind: "service", id: `act_anon_${id}` }, preAuth: true } as CtxSeed);
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => (e as DoorError).error?.code);
  return { invoke, from, code };
}

test("one source using up its redeems does not block another source", async () => {
  const { invoke, from, code } = rig();
  const a = [await code(invoke("tool.redeem", { token: "t1" }, from("a"))), await code(invoke("tool.redeem", { token: "t2" }, from("a"))), await code(invoke("tool.redeem", { token: "t3" }, from("a"))), await code(invoke("tool.redeem", { token: "t4" }, from("a")))];
  assert.deepEqual(a, ["ok", "ok", "ok", "rate_limit.exceeded"]);
  assert.equal(await code(invoke("tool.redeem", { token: "t5" }, from("b"))), "ok", "another source is not blocked");
});

test("one token tried again and again is stopped, from any number of sources", async () => {
  const { invoke, from, code } = rig();
  assert.equal(await code(invoke("tool.redeem", { token: "guess" }, from("a"))), "ok");
  assert.equal(await code(invoke("tool.redeem", { token: "guess" }, from("b"))), "ok");
  assert.equal(await code(invoke("tool.redeem", { token: "guess" }, from("c"))), "rate_limit.exceeded");
  assert.equal(await code(invoke("tool.redeem", { token: "another" }, from("c"))), "ok");
});

test("the real redeem capability is limited per source and per token", () => {
  const c = (registry as unknown as { capabilities: Array<{ name: string; rate?: { scope: string }; rateByInput?: { pointer: string } }> }).capabilities.find((x) => x.name === "access.actors.redeem");
  assert.equal(c?.rate?.scope, "principal");
  assert.equal(c?.rateByInput?.pointer, "/token");
});
