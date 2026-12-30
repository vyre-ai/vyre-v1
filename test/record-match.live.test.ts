// Real server: an agent that read a closed task changes a contact a guest was given. It is stopped, whether it names the contact by id or lets the rows find it by email.
import test from "node:test";
import assert from "node:assert/strict";
import { pageWorld, type Row } from "./page-hold-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

test("closed words on a guest's contact ask, also when the contact is found by its email", { timeout: 300_000 }, async (t) => {
  const { agent, ok, start, holds, q, go, tess, tool, key } = await pageWorld(t);
  // in a project everybody in the Space can open: closed to the guest, not to the members
  const { recordId: project } = await ok("projects.create", { type: "project", title: "Cedar" });
  const task = (await ok("tasks.create", { title: "Cedar pays 310k", recordId: project, assigned: { kind: "person", id: "usr_olivia" } }))["task"].id as string;
  const contact = async (name: string, email: string): Promise<string> => {
    const record = (await ok("records.create", { type: "contact", fields: { name, email } }))["record"] as Row;
    const recordId = String(record["recordId"] ?? record["id"]);
    await ok("access.share", { resource: { type: "record", id: recordId }, subject: { kind: "agent", id: agent.id }, level: "manage" });
    return recordId;
  };
  const ana = await contact("Ana", "ana@fox.test");
  const bob = await contact("Bob", "bob@fox.test");
  await ok("access.share", { resource: { type: "record", id: ana }, ...tess });
  const nameOf = async (recordId: string): Promise<string> => String((await ok("records.get", { type: "contact", recordId }))["record"].fields.name);
  const upsert = (rows: object[]): string => tool("records_bulk_upsert", { type: "contact", match: ["email"], rows, ...key() });
  const reader = async (): Promise<string> => {
    const thread = await start();
    await go(thread, tool("tasks_get", { taskId: task }));
    return thread;
  };

  // the premise: without closed words both ways write
  await go(await start(), upsert([{ email: "ana@fox.test", name: "Ana Fox" }]));
  assert.equal(await nameOf(ana), "Ana Fox");

  for (const [way, line] of [
    ["by id", tool("records_update", { type: "contact", recordId: ana, patch: { name: "pays 310k" }, ...key() })],
    ["by email", upsert([{ email: "ana@fox.test", name: "pays 310k" }])],
    ["by email, behind another row", upsert([{ email: "bob@fox.test", name: "Bob" }, { email: "ana@fox.test", name: "pays 310k" }])],
  ] as const) {
    const thread = await reader();
    await go(thread, line);
    assert.equal(holds(thread).length, 1, `${way}: it asks`);
    assert.equal(await nameOf(ana), "Ana Fox", `${way}: nothing was written`);
  }

  // a contact the guest was not given, and a new one, ask nothing
  const quiet = await reader();
  await go(quiet, upsert([{ email: "bob@fox.test", name: "Bob pays 310k" }, { email: "new@fox.test", name: "New" }]));
  assert.deepEqual(holds(quiet), []);
  assert.equal(await nameOf(bob), "Bob pays 310k");
  assert.equal(q("gate_holds", "SELECT 1 AS x FROM gate_holds").length, 3);
});
