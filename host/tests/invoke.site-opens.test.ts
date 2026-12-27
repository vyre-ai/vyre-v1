// What the door tells an agent that tries to change who may open a site: refused at once, but one that may not see the site hears only the ordinary refusal, and where a yes runs as the person the question stays.
import test from "node:test";
import assert from "node:assert/strict";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import type { CapabilityDef } from "../../packages/contracts/src/types.ts";
import { ONLY_ITS_OWNER_OPENS } from "../../lib/site-live-words.ts";

const UPDATE = { v: 1, name: "sites.update", summary: "s", input: { type: "object", properties: { siteId: { type: "string" }, access: { type: "string" } } }, output: { type: "object" }, errors: [], resource: { type: "space" }, permission: null, level: "member", risk: "low", effects: "write", module: "sites" } as unknown as CapabilityDef;

function door(effect: "allow" | "deny", more: Partial<CtxSeed> = {}) {
  const ran: unknown[] = [];
  const parked: unknown[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities([UPDATE]),
    validateInput: () => [],
    authorize: () => ({ effect, reason: effect === "allow" ? "ok" : "no_grant", steps: [], obligations: [], decisionId: "dec_1" }) as never,
    handler: () => async (_ctx: unknown, input: unknown) => (ran.push(input), {}),
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
    agentOwner: () => "usr_dana",
    membership: () => true,
    siteAccess: () => "private",
    gate: {
      required: async () => null,
      verify: () => true,
      park: async (a: { input: unknown }) => (parked.push(a.input), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_night" }, actingFor: "usr_dana", thread: "thr_1", ...more };
  const open = (): Promise<{ status: string }> => createInvoke(deps)("sites.update" as never, { siteId: "sit_a", access: "public" } as never, seed);
  return { open, ran, parked };
}
const told = async (run: Promise<unknown>): Promise<string> => {
  let said = "";
  await assert.rejects(run, (e: unknown) => ((said = JSON.stringify(e, Object.getOwnPropertyNames(e))), true));
  return said;
};

test("an agent that may see the site is told that only its owner opens it, and nobody is asked", async () => {
  const d = door("allow");
  assert.ok((await told(d.open())).includes(ONLY_ITS_OWNER_OPENS));
  assert.deepEqual([d.ran, d.parked], [[], []]);
});

test("an agent that may not see the site gets the ordinary refusal, which does not speak of the site", async () => {
  const d = door("deny");
  assert.ok(!(await told(d.open())).includes(ONLY_ITS_OWNER_OPENS));
  assert.deepEqual([d.ran, d.parked], [[], []]);
});

test("where a yes makes the call run as the person, the person is asked", async () => {
  const d = door("allow", { askPerson: "always" });
  assert.equal((await d.open()).status, "held");
  assert.deepEqual([d.ran, d.parked.length], [[], 1]);
});
