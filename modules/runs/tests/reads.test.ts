// What a Run read is shown only to somebody who may read it: in every Run that belongs to it, field by field, and in the words it leaves behind.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, engine, newRun } from "../fixtures/seed.ts";
import { drive } from "../handlers/engine.ts";

const ROW = { id: "rec_1", type: "contact", fields: { name: "SECRET-ROW", email: "a@b.test" } };

/** `mine` is what the person asking may read of the row: its fields, or nothing at all. */
function world(mine: Record<string, unknown> | null) {
  const h = harness();
  h.callee("records.get_many", () => ({ rows: mine ? [{ id: ROW.id, fields: mine }] : [] }));
  h.callee("notifications.notify", () => ({}));
  h.callee("tasks.create", () => ({}));
  const start = async (over: Record<string, unknown> = {}): Promise<string> =>
    (await h.call("runs.start", newRun(over), engine)).runId as string;
  /** A step that reads the row, then a step that fails with the row in its words. */
  const readThenFail = async (id: string): Promise<void> => {
    await h.engineRun(engine, (ctx) =>
      drive(ctx, id, [{ id: "find", effects: "read" }, { id: "say", effects: "read" }], async (s) => {
        if (s.id === "find") return { output: { rows: [ROW] } };
        throw Object.assign(new Error("found SECRET-ROW"), {
          error: { code: "run.stopped", message: "found SECRET-ROW", retryable: false },
        });
      }),
    );
  };
  return { h, start, readThenFail };
}

const refused = /records you cannot see/;

test("a Run that belongs to one that read rows is closed too, whichever of them read", async () => {
  const w = world(null);
  for (const reader of ["parent", "child"]) {
    const parent = await w.start();
    const child = await w.start({ parentRun: parent });
    const [read, other] = reader === "parent" ? [parent, child] : [child, parent];
    await w.h.engineRun(engine, (ctx) => drive(ctx, read, [{ id: "find", effects: "read" }], async () => ({ output: { rows: [ROW] } })));
    await w.h.engineRun(engine, (ctx) => drive(ctx, other, [{ id: "x", effects: "read" }], async () => ({ output: {} })));
    await assert.rejects(w.h.call("runs.step_io", { runId: other, step: "x" }, alice), refused, reader);
  }
});

test("one closed field closes what the Run read", async () => {
  const w = world({ name: ROW.fields.name });
  const id = await w.start();
  await w.readThenFail(id);
  await assert.rejects(w.h.call("runs.step_io", { runId: id, step: "find" }, alice), refused);
});

test("the result and reason of a Run that read rows quote nothing, to anybody", async () => {
  const w = world(ROW.fields);
  const id = await w.start();
  await w.readThenFail(id);
  const run = await w.h.call("runs.get", { runId: id }, alice);
  assert.equal(run.run.status, "failed");
  assert.doesNotMatch(JSON.stringify(run), /SECRET-ROW/);
  assert.doesNotMatch(JSON.stringify(w.h.allEvents), /SECRET-ROW/);
});

test("why a step failed is kept from somebody who may not read what the Run read, and shown to somebody who may", async () => {
  for (const [mine, sees] of [[ROW.fields, true], [null, false]] as const) {
    const w = world(mine);
    const id = await w.start();
    await w.readThenFail(id);
    const out = JSON.stringify(await w.h.call("runs.steps", { runId: id }, alice));
    assert.equal(out.includes("found SECRET-ROW"), sees, out);
  }
});
