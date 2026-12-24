// An agent from outside is refused for words that are not open to everyone. Its person is asked only when the call it made itself was refused: a call inside another may come after something was already saved, and a yes would save that again.
import test from "node:test";
import assert from "node:assert/strict";
import { AccessSnapshot, authorize } from "../../kernel/src/authorize/index.ts";
import { closedDetails, notOpen } from "../../lib/closed-words.ts";
import { createInvoke, indexCapabilities } from "../src/invoke.ts";
import type { CtxSeed, InvokeDeps } from "../src/invoke.ts";
import { fail } from "../src/routes/errors.ts";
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
    effects: "write",
    emits: [],
    idempotency: "natural",
    surfaces: {},
    examples: [],
  }) as unknown as CapabilityDef;

function door(): { call: (name: string, mayAsk?: boolean) => Promise<{ status: string }>; saved: string[]; asked: string[] } {
  const s = new AccessSnapshot();
  s.putPrincipal({ id: "usr_dana", kind: "person", status: "active", name: "Dana" });
  s.putPrincipal({ id: "agt_code", kind: "agent", status: "active", name: "Code" });
  s.putResource({ id: "spc_1", type: "space", parent_id: null, label: 0, owner_id: "usr_dana", holds: 0 });
  for (const id of ["usr_dana", "agt_code"]) s.putGrant({ id: `gnt_${id}`, subject_kind: "actor", subject_id: id, resource_type: "space", resource_id: "spc_1", level: "manage" });
  const saved: string[] = [];
  const asked: string[] = [];
  const deps: InvokeDeps = {
    caps: indexCapabilities(["tasks.first", "tasks.words", "tasks.two"].map(cap)),
    validateInput: () => [],
    authorize: (req) => authorize(s, req),
    handler: (name: string) => async (ctx, input) => {
      if (name === "tasks.words") throw fail("validation.precondition_failed", "0".repeat(32), { message: notOpen("here"), details: closedDetails((input as { mayAsk: boolean }).mayAsk) });
      if (name === "tasks.first") saved.push("first");
      else {
        await ctx.call("tasks.first" as never, {});
        await ctx.call("tasks.words" as never, input);
      }
      return {};
    },
    commit: async (b) => b.events.map((e, i) => ({ ...e, seq: i + 1 })),
    publish: () => {},
    now: () => 1_000,
    gate: {
      required: async () => null,
      verify: () => false,
      park: async (a: { cap: CapabilityDef }) => (asked.push(a.cap.name), { taskId: "tsk_1" }),
    } as unknown as NonNullable<InvokeDeps["gate"]>,
  };
  const seed: CtxSeed = { space: "spc_1", principal: { kind: "agent", id: "agt_code" }, actingFor: "usr_dana", readIn: "outside:usr_dana", askPerson: "if_refused" };
  return { call: (name, mayAsk = true) => createInvoke(deps)(name as never, { mayAsk }, seed), saved, asked };
}
const refused = (e: unknown): boolean => /not_open_to_everyone/.test(JSON.stringify(e));

test("the call it made itself waits for its person", async () => {
  const d = door();
  assert.equal((await d.call("tasks.words")).status, "held");
  assert.deepEqual(d.asked, ["tasks.words"]);
});

test("words that are not its person's to give are refused, and nobody is asked", async () => {
  const d = door();
  await assert.rejects(d.call("tasks.words", false), refused);
  assert.deepEqual(d.asked, []);
});

test("a call that saved something before it was refused inside is not asked about: a yes would save that twice", async () => {
  const d = door();
  await assert.rejects(d.call("tasks.two"), refused);
  assert.deepEqual([d.saved, d.asked], [["first"], []]);
});
