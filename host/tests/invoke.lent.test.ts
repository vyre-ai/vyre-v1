// The door lends a chat's folder to its agent (Req.lent) only for the named reading and saving calls, in that chat, while the person who put the chat there is the one asking; and it says
// Ctx.byHand only for a person with no agent, chat, Run or yes behind the call, which is what the lending is recorded from.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, createRateLimiter, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string) =>
  ({
    v: 1, name, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], permission: null, level: "view", risk: "low", emits: [],
    idempotency: "natural", surfaces: {}, examples: [], effects: "read", resource: { type: "file", id: "/fileId" },
  }) as unknown as CapabilityDef;

function rig() {
  const seen: { lent: string | undefined; byHand: boolean | undefined } = { lent: undefined, byHand: undefined };
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap("files.read"), cap("files.delete")]),
    validateInput: () => [],
    authorize: (req) => {
      seen.lent = req.lent;
      return { effect: "allow" } as never;
    },
    membership: () => true,
    lentFolder: (thread) => (thread === "thr_in" ? { folder: "fld_trip", person: "usr_ana" } : undefined),
    handler: () => async (ctx: { byHand?: boolean }) => {
      seen.byHand = ctx.byHand;
      return {};
    },
    commit: async () => [],
    audit: () => {},
    idem: { once: async (_p: string, _c: string, _k: string, _i: unknown, run: () => Promise<unknown>) => run() } as never,
    rate: createRateLimiter(),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 1_000,
  };
  const invoke = createInvoke(deps);
  return async (name: string, seed: Partial<CtxSeed>) => {
    seen.lent = undefined;
    seen.byHand = undefined;
    const r = await invoke(name, { fileId: "fil_1" }, { space: "spc_1", principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_ana", thread: "thr_in", ...seed });
    assert.equal(r.status, "ok");
    return { ...seen };
  };
}

test("the folder is lent in its chat, for its person, for reading and saving only", async () => {
  const run = rig();
  assert.equal((await run("files.read", {})).lent, "fld_trip");
  assert.equal((await run("files.read", { thread: "thr_run", folderChat: "thr_in" })).lent, "fld_trip", "the engine saving back what the turn made");
  assert.equal((await run("files.read", { actingFor: "usr_ben" })).lent, undefined, "a colleague asks in the same chat");
  assert.equal((await run("files.read", { thread: "thr_other" })).lent, undefined);
  assert.equal((await run("files.delete", {})).lent, undefined, "deleting is at the same level as saving");
  assert.equal((await run("files.read", { principal: { kind: "person", id: "usr_ana" } })).lent, undefined);
});

test("by hand is a person with nothing behind the call", async () => {
  const run = rig();
  const hand: Partial<CtxSeed> = { principal: { kind: "person", id: "usr_ana" }, actingFor: undefined, thread: undefined };
  assert.equal((await run("files.read", hand)).byHand, true);
  for (const behind of [{ forAgent: "agt_1" }, { thread: "thr_in" }, { run: "run_1" }, { step: "s1" }, { approval: "tsk_1" }, { setupGrant: "g1" }, { origin: "engine" }, { origin: "mcp" }])
    assert.equal((await run("files.read", { ...hand, ...(behind as Partial<CtxSeed>) })).byHand, undefined, JSON.stringify(behind));
  assert.equal((await run("files.read", {})).byHand, undefined, "an agent");
});
