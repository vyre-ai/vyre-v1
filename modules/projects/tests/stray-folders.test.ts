// The first start after the update: folders moved out of their project before that was refused are tied back by access, or the project's lead is asked to look, once.
import test from "node:test";
import assert from "node:assert/strict";
import { DANA, harness } from "../fixtures/harness.ts";
import { backfill, onRecordEvent } from "../handlers/folders.ts";

const STRAYS = "host.hook.call.access.strays";
const TIE = "host.hook.call.access.tie_back";
type Input = { input: { pairs: { folderId: string; recordId: string }[]; folderId: string } };

async function rig(tied: (folderId: string) => boolean) {
  const h = harness();
  for (const title of ["One", "Two"]) {
    const id = h.world.next("rec");
    h.world.records.set(id, { id, type: "project", fields: { title } });
    await onRecordEvent(h.ctx, { name: "record.created", payload: { recordId: id, type: "project", fields: {} }, actor: DANA });
  }
  await backfill(h.ctx);
  h.ctx.db.run("DELETE FROM projects_sweeps WHERE name = 'tie-strays-v1'");
  h.world.calls.length = 0;
  h.world.handlers[STRAYS] = ((i: Input) => ({ strays: i.input.pairs.map(({ folderId, recordId }) => ({ folderId, recordId })) })) as never;
  h.world.handlers[TIE] = ((i: Input) => ({ tied: tied(i.input.folderId) })) as never;
  h.world.handlers["tasks.create"] = (() => ({ taskId: "tsk_1" })) as never;
  return h;
}

test("every project folder is asked about once, and one that is tied back needs nobody", async () => {
  const h = await rig(() => true);
  await backfill(h.ctx);
  assert.equal(h.only(TIE).length, 2);
  assert.equal(h.only("tasks.create").length, 0);
  await backfill(h.ctx);
  assert.equal(h.only(STRAYS).length, 1, "not at every start");
});

test("a folder that can not be tied back is left, and a person is asked to look", async () => {
  const h = await rig(() => false);
  await backfill(h.ctx);
  const tasks = h.only("tasks.create").map((c) => c.input as { title: string; assigned: { kind: string; id: string }; recordId: string });
  assert.equal(tasks.length, 2);
  for (const t of tasks) {
    assert.match(t.title, /moved out of its project/);
    const project = (h.ctx.db.all(`SELECT "projectId" FROM projects_project WHERE "recordId" = ?`, t.recordId) as { projectId: string }[])[0]!;
    const leads = (h.ctx.db.all(`SELECT "principal" FROM projects_member WHERE "projectId" = ? AND "role" = 'lead'`, project.projectId) as { principal: string }[]).map((l) => l.principal);
    if (leads.length > 0) assert.ok(leads.includes(t.assigned.id), "the lead");
    else assert.deepEqual(t.assigned, { kind: "role", id: "rol_admin" });
  }
});

test("when access or the task does not answer, the next start tries again", async () => {
  const h = await rig(() => false);
  h.world.down.add(STRAYS);
  await backfill(h.ctx);
  assert.equal(h.only(TIE).length, 0);
  h.world.down.delete(STRAYS);
  h.world.down.add("tasks.create");
  await backfill(h.ctx);
  h.world.down.delete("tasks.create");
  h.world.calls.length = 0;
  await backfill(h.ctx);
  assert.equal(h.only("tasks.create").length, 2, "nobody had been told yet");
});
