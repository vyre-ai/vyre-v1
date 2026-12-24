// An agent with both lists: "may not use" wins over "only these".
import test from "node:test";
import assert from "node:assert/strict";
import { agentAllows } from "../src/tools/access.ts";
import type { ToolDef } from "../src/tools/types.ts";

const t = { name: "records_query", toolset: "records", cap: "records.query" } as ToolDef;

test("a tool on both lists is refused", () => {
  assert.equal(agentAllows({ allow: ["records_query"] }, t), true);
  assert.equal(agentAllows({ allow: ["records_query"], deny: ["records"] }, t), false);
  assert.equal(agentAllows({ allow: ["records"], deny: ["records_query"] }, t), false);
});
