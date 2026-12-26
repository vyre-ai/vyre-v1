// What a model reads on the task tool: a task from somebody else's text goes to the person it names, on the day it names.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modelSchema } from "../src/tools/catalog.ts";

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
