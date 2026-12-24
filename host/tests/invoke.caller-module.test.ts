// A nested call carries the module that owns the calling capability (ctx.callerModule), taken from the registry the host loaded, so a check that trusts a module (access.reach_grant) does not rest on a capability name any app could declare.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({
    v: 1,
    name,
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
  }) as unknown as CapabilityDef;

test("a nested call sees the calling capability's name and the module that owns it; a call from outside sees neither", async () => {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const seen: Record<string, unknown> = {};
  const own = (name: string, module: string) => ({ ...cap(name), module }) as unknown as CapabilityDef;
  const deps: InvokeDeps = {
    caps: indexCapabilities([own("chat.x", "files"), own("threads.set_reach", "chat"), own("access.inner", "access")]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) => async (ctx) => {
      const c = ctx as { callerCap?: string; callerModule?: string };
      seen[name] = [c.callerCap ?? null, c.callerModule ?? null];
      if (name !== "access.inner") await ctx.call("access.inner" as never, {});
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "person", id: "usr_dana" } };
  await createInvoke(deps)("chat.x", {}, seed);
  assert.deepEqual(seen["chat.x"], [null, null]);
  assert.deepEqual(seen["access.inner"], ["chat.x", "files"], "a capability named chat.x that the files module owns says files");
  await createInvoke(deps)("threads.set_reach", {}, seed);
  assert.deepEqual(seen["access.inner"], ["threads.set_reach", "chat"]);
});
