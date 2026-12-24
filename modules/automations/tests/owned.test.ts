// The removal wizard's host calls for automations (members.owned).
// @reads /modules/automations/impl.ts
import test from "node:test";
import assert from "node:assert/strict";
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { hostCalls } from "../impl.ts";

function ctxOf(rows: unknown[]) {
  const ran: { sql: string; args: unknown[] }[] = [];
  const ctx = {
    now: () => 1000,
    db: {
      all: (sql: string) => (sql.includes("automations_versions") ? [] : rows),
      run: (sql: string, ...args: unknown[]) => {
        ran.push({ sql, args });
        return { changes: 3 };
      },
    },
  } as unknown as Ctx;
  return { ctx, ran };
}

test("owned_by lists the automations of the person", async () => {
  const { ctx } = ctxOf([{ id: "aut_1", name: "Weekly digest" }]);
  assert.deepEqual((await hostCalls["automations.owned_by"](ctx, { person: "usr_a" })).automations, {
    count: 1,
    sample: [{ type: "automation", id: "aut_1", title: "Weekly digest" }],
    ids: ["aut_1"],
  });
});

test("pause and delete update the definitions and answer how many", () => {
  const { ctx, ran } = ctxOf([]);
  const does = (kind: string, action: string) => hostCalls["automations.reassign_owned"](ctx, { person: "usr_a", kind, action });
  assert.equal(does("automations", "pause"), 3);
  assert.match(ran[0]!.sql, /"status" = 'paused'/);
  assert.equal(does("automations", "delete"), 3);
  assert.equal(does("agents", "delete"), 0);
});

type Def = { triggers?: object[]; nodes?: object[] };
/** The row after the first step of a hand-over: is it still on, and as whom does it run? */
function rested(kind: string, runsAs: string | null, def: Def, status = "on"): [unknown, unknown] {
  const row = { id: "aut_1", name: "x", kind, owner_id: "usr_a", status, runs_as: runsAs, version: 1, definition: JSON.stringify({ triggers: [{ key: "webhook" }], nodes: [], ...def }) };
  const { ctx, ran } = ctxOf([row]);
  (ctx as unknown as { emit: () => void }).emit = () => undefined;
  assert.equal(hostCalls["automations.reassign_owned"](ctx, { person: "usr_a", kind: "automations", action: "reassign", to: "usr_b", id: "aut_1", step: "rest" }), 0);
  const saved = ran[0]?.args;
  return saved ? [saved[7], saved[16]] : [status, runsAs];
}
const FIND = { nodes: [{ id: "n1", key: "records.find", input: { type: "{{trigger.type}}" } }] };
const ADD = { nodes: [{ id: "n1", key: "records.create", input: { type: "contact" } }] };

test("a hand-over switches off what would work with a person's rights, and nothing else", () => {
  assert.deepEqual(rested("personal", null, ADD), ["paused", null]);
  assert.deepEqual(rested("space", "usr_a", ADD), ["on", null], "its own rights only");
  assert.deepEqual(rested("space", "usr_a", FIND), ["paused", null], "reads a list, also one it works out while it runs");
  assert.deepEqual(rested("space", null, { triggers: [{ key: "record_change" }] }), ["paused", null], "is handed a record as a person sees it");
  assert.deepEqual(rested("space", "usr_a", { nodes: [{ id: "n1", key: "ai", input: { reviewer: { kind: "agent", id: "agt_1" } } }] }), ["paused", null], "asks an agent");
  assert.deepEqual(rested("space", "usr_c", FIND), ["on", "usr_c"], "somebody who is still here turned it on");
  assert.deepEqual(rested("personal", null, ADD, "draft"), ["draft", null], "what was not on stays as it was");
});
