// An agent writing a to-do for itself shows nobody anything new, so nobody is asked (31 Dec). Its own person reads it; the words came from something that person may open.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { company, key, tool } from "./closed-words-kit.ts";
import type { Company } from "./closed-words-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const LIMIT = { timeout: 100_000 };
let c: Company;

before(async () => void (c = await company()), { timeout: 300_000 });
after(() => c?.stop());

test("an agent files its own to-do after reading something closed", LIMIT, async () => {
  const p = (await c.olivia("projects.create", { type: "project", title: "Source" })) as { projectId: string; recordId: string };
  await c.olivia("access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
  await c.pump();
  const secret = (await c.olivia("tasks.create", { title: "Limit is 310k", recordId: p.recordId, assigned: { kind: "person", id: "usr_olivia" } })).task.id as string;
  const made = await c.turn(await c.chat(), tool("tasks_get", { taskId: secret }), tool("tasks_create", { title: "Prepare", summary: "Walk away at 310k", assigned: { kind: "agent", id: c.agent }, ...key() }));
  console.log(made.slice(-900));
  assert.match(made, /"kind":"work","title":"Prepare/);
});
