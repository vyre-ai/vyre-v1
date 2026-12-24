// A check of an automation's steps that finds nothing wrong gives the agent only its own words back, so it is not something the agent read. One that finds something may name what it looked up (host/src/seams/answer-reads.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import { peekReads } from "../src/seams/answer-reads.ts";
import type { InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";

const cap = (name: string): CapabilityDef =>
  ({ v: 1, name, summary: "s", input: { type: "object", properties: {} }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects: "read", emits: [], idempotency: "natural", surfaces: {}, examples: [] }) as unknown as CapabilityDef;

/** What stays noted after one call that answers `answer`, in a chat of its own. */
async function readBy(name: string, answer: unknown, thread: string): Promise<string[]> {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_night", kind: "agent", status: "active", name: "Night" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_night"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const quiet = (): void => {};
  const deps: InvokeDeps = {
    caps: indexCapabilities([cap(name)]),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: () => async () => answer,
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: quiet,
    now: () => 1_000,
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet } as never,
    agentOwner: () => "usr_dana",
    membership: () => true,
    typeOf: () => undefined,
  };
  const seed = { space: "spc_1", principal: { kind: "agent" as const, id: "agt_night" }, actingFor: "usr_dana", thread };
  const got = (await createInvoke(deps)(name as never, {} as never, seed)) as { status: string; output: unknown };
  assert.equal(got.status, "ok");
  assert.deepEqual(got.output, answer, "the agent still gets the answer");
  return peekReads(thread, "agt_night", "usr_dana").map((r) => r.type);
}

test("a check that finds nothing wrong is not something the agent read", async () => {
  assert.deepEqual(await readBy("automations.validate", { ok: true, issues: [] }, "thr_clean"), []);
});

test("a check that finds something wrong counts: it may name a skill or a Journey value the agent never typed", async () => {
  const issues = [{ nodeId: "a", severity: "error", message: 'The skill "x" is not in this Space. Skills: cedar-merger.' }];
  assert.ok((await readBy("automations.validate", { ok: false, issues }, "thr_named")).includes("space"));
});

test("an answer that is not exactly a clean check counts", async () => {
  const odd: unknown[] = [{ ok: true }, { ok: true, issues: "none" }, { ok: true, issues: [], note: "Cedar pays 310k" }];
  for (const [i, answer] of odd.entries()) assert.ok((await readBy("automations.validate", answer, `thr_odd${i}`)).includes("space"), JSON.stringify(answer));
});

test("the same answer from another call counts", async () => {
  assert.ok((await readBy("automations.look", { ok: true, issues: [] }, "thr_other")).includes("space"));
});
