// Who filled in a step of an automation: only the step says it (ctx.byAgent), and the activity log then names that agent beside the person whose name the step used.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { AuditRow, CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({ name, v: 1, summary: "s", input: { type: "object" }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "view", risk: "low", effects: "write", emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

async function run(over: Partial<CtxSeed>, input: object = {}): Promise<{ seen: unknown[]; typed: unknown[]; words: unknown[]; log: AuditRow[] }> {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  const seen: unknown[] = [];
  const typed: unknown[] = [];
  const words: unknown[] = [];
  const log: AuditRow[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap("example.outer"), cap("example.inner")]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name) => async (ctx) => {
      seen.push(ctx.byAgent);
      typed.push(ctx.typedBy);
      words.push(ctx.stepWord);
      if (name === "example.outer") await ctx.call("example.inner" as never, {});
      return {};
    },
    commit: async (b) => {
      if (b.audit) log.push(b.audit);
      return b.events;
    },
    publish: () => undefined,
    now: () => 1_000,
  };
  await createInvoke(deps)("example.outer", input, { space: "spc_1", principal: { kind: "person", id: "usr_dana" }, ...over });
  return { seen, typed, words, log };
}
const step = { automationId: "aut_1", nodeId: "n", defHash: "h" };

test("a step an agent filled in, or wrote, names that agent, also in what it calls and in the log", async () => {
  for (const by of [{ chosen: { agentId: "agt_a" } }, { wrote: { agentId: "agt_a" } }, { chosen: { agentId: "agt_a" }, wrote: { agentId: "agt_b" } }]) {
    const r = await run({ step: { ...step, ...by } });
    assert.deepEqual(r.seen, ["agt_a", "agt_a"]);
    assert.deepEqual(r.log.map((x) => [x.principal, x.targets]), Array(2).fill(["usr_dana", [{ kind: "agent", id: "agt_a" }]]));
  }
});

test("a person's own step and a caller who writes the name in the input name nobody", async () => {
  for (const r of [await run({ step }), await run({}, { byAgent: "agt_a", step: { ...step, chosen: { agentId: "agt_a" } } })]) {
    assert.deepEqual(r.seen, [undefined, undefined]);
    assert.deepEqual(r.log, []);
  }
});

test("who only typed the words is told apart: the call and the log stay the person's, and a caller can not say it", async () => {
  const r = await run({ step: { ...step, typedBy: "agt_a" } });
  assert.deepEqual([r.typed, r.seen, r.log], [["agt_a", "agt_a"], [undefined, undefined], []]);
  assert.deepEqual((await run({}, { typedBy: "agt_a", step: { ...step, typedBy: "agt_a" } })).typed, [undefined, undefined]);
});

test("whose word a step is stays with the call the step makes itself, and nobody can bring it along", async () => {
  const word = { person: "usr_dana", root: "run_1/n" };
  assert.deepEqual((await run({ stepWord: word, step: { ...step, word } })).words, [word, undefined]);
  assert.deepEqual((await run({ step: { ...step, word } }, { stepWord: word, word })).words, [undefined, undefined]);
});
