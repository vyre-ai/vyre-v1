// What a model reads on the task tool: a task from somebody else's text goes to the person it names, on the day it names.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modelSchema } from "../src/tools/catalog.ts";
import { createToolSession } from "../src/tools/index.ts";
import { loadGenerated, validatingInvoke } from "../src/tools/harness.ts";

const { tools } = JSON.parse(readFileSync(new URL("../../generated/mcp-tools.json", import.meta.url), "utf8")) as { tools: { name: string; inputSchema: unknown }[] };
const tool = tools.find((t) => t.name === "tasks_create")!;
const shown = modelSchema(tool.inputSchema, "tasks.create").schema as { properties: Record<string, { description?: string }>; required: string[] };

test("the task tool says to put it on the person the text names, and asks only when the name is unclear", () => {
  assert.match(shown.properties["assigned"]!.description!, /the person the text names/);
  assert.match(shown.properties["assigned"]!.description!, /ask only if it fits two or nobody/);
  assert.ok(!shown.required.includes("assigned"));
});

test("the task tool takes a plain day, and shows no milliseconds to sum up for it", () => {
  assert.match(shown.properties["dueDay"]!.description!, /^Day or time: YYYY-MM-DD/);
  for (const hidden of ["due", "decisionId", "payloadHash"]) assert.equal(shown.properties[hidden], undefined, hidden);
  assert.ok(shown.properties["dueInMinutes"]);
});

/** One call of the task tool as a model makes it, and what reached the server. */
async function make(extra: Record<string, unknown>) {
  const loaded = loadGenerated();
  const { invoke, sent } = validatingInvoke(loaded.caps);
  const s = createToolSession({ catalog: loaded.catalog, defaults: loaded.defaults, invoke, levelFor: () => "manage", canEngineer: () => true, localPolicy: () => ({ action: "run" }) as never, traceId: () => "trace_fixed" });
  s.preload("thr_current1", ["tasks_create"]);
  const ctx = { space: "spc_1", agentId: "agt_intake", asker: "usr_dana", thread: { threadId: "thr_current1", kind: "chat" as const, planMode: false }, turnId: "trn_due", callId: "toolu_due" };
  const out = await s.call(ctx, "tasks_create", { title: "Call the bank", ...extra });
  return { res: (out as { result: { ok: boolean } }).result, input: sent.find((x) => x.cap === "tasks.create")?.input as Record<string, unknown> | undefined };
}

// Old skills and saved habits say `due`: the first call has to work, though the tool no longer shows that name
for (const [name, given, want] of [
  ["milliseconds", 1798621200000, { due: 1798621200000 }],
  ["milliseconds written as text", "1798621200000", { due: 1798621200000 }],
  ["a plain day", "2026-12-30", { dueDay: "2026-12-30" }],
  ["a day and a time", "2026-12-30T09:00", { dueDay: "2026-12-30T09:00" }],
  ["a time with a space and seconds", "2026-12-30 09:00:00", { dueDay: "2026-12-30T09:00" }],
  ["a time that says its own zone", "2026-12-30T09:00:00+07:00", { due: Date.parse("2026-12-30T02:00:00Z") }],
] as const)
  test(`a model that still says due, with ${name}, makes the task`, async () => {
    const { res, input } = await make({ due: given });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual({ ...(input!["due"] === undefined ? {} : { due: input!["due"] }), ...(input!["dueDay"] === undefined ? {} : { dueDay: input!["dueDay"] }) }, want);
  });

test("the Gate marks on a task card are still not the model to write", async () => {
  const { res, input } = await make({ decisionId: "dec_one" });
  assert.equal(res.ok, false);
  assert.equal(input, undefined);
});
