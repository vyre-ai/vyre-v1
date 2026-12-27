// What a Run read is shown only to somebody who may read it: in every Run that belongs to it, field by field, and in the words it leaves behind.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, engine, newRun } from "../fixtures/seed.ts";
import { drive } from "../handlers/engine.ts";
import { noteFile, noteLooked, whatItRead } from "../handlers/step-records.ts";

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

test("a Run that was handed one word of a contact is as closed as the contact, also when the Run that read it is gone", async () => {
  for (const [mine, sees] of [[ROW.fields, true], [{ email: ROW.fields.email }, false], [null, false]] as const) {
    const w = world(mine);
    const first = await w.start({ read: { type: "contact", recordId: "rec_2", fields: ["name"] } });
    w.h.callee("records.get_many", (i: { ids: string[] }) => ({ rows: mine ? i.ids.map((id) => ({ id, fields: mine })) : [] }));
    await w.h.engineRun(engine, (ctx) => drive(ctx, first, [{ id: "find", effects: "read" }], async () => ({ output: { rows: [ROW] } })));
    const second = (await w.h.call("runs.start", newRun(), { ...engine, run: first })).runId as string;
    const third = (await w.h.call("runs.start", newRun(), { ...engine, run: second })).runId as string;
    const tried = await w.start({ given: first });
    const other = await w.start();
    assert.deepEqual(await w.h.call("runs.erase", { runId: first, idempotencyKey: "gone" }, engine), { erased: true });
    for (const [id, open] of [[second, sees], [third, sees], [tried, sees], [other, true]] as const) {
      await w.h.engineRun(engine, (ctx) => drive(ctx, id, [{ id: "n1", effects: "read" }], async () => ({ output: { who: "SECRET-ROW" } })));
      const ask = w.h.call("runs.step_io", { runId: id, step: "n1" }, alice);
      if (open) assert.match(JSON.stringify(await ask), /SECRET-ROW/);
      else await assert.rejects(ask, refused);
    }
    for (const runId of [second, third, tried]) await w.h.call("runs.erase", { runId, idempotencyKey: runId }, engine);
    assert.deepEqual(w.h.db.all("SELECT * FROM runs_record_reads"), [], "an erased Run leaves no record behind");
  }
});

test("a Run handed two parts of one contact by two older Runs needs both", async () => {
  for (const [mine, sees] of [[{ name: "n" }, false], [{ email: "e" }, false], [{ name: "n", email: "e" }, true]] as const) {
    const w = world(mine);
    const part = (field: string): Promise<string> => w.start({ read: { type: "contact", recordId: ROW.id, fields: [field] } });
    const id = (await w.h.call("runs.start", newRun({ given: await part("name") }), { ...engine, run: await part("email") })).runId as string;
    await w.h.engineRun(engine, (ctx) => drive(ctx, id, [{ id: "n1", effects: "read" }], async () => ({ output: { who: "SECRET-ROW" } })));
    const ask = w.h.call("runs.step_io", { runId: id, step: "n1" }, alice);
    if (sees) assert.match(JSON.stringify(await ask), /SECRET-ROW/);
    else await assert.rejects(ask, refused);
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

// ---- files: a row of a table does not name its file, so each file is noted when the Run opens it ----

const JUNO = { kind: "agent", id: "agt_juno", actingFor: alice.id } as unknown as typeof alice;

/** `opens` is who may open the file; `whole` whether AI may have all of it. */
function table(opens: boolean, whole: boolean | null) {
  const h = harness(whole === null ? {} : { filesWholeForAgents: async () => whole });
  h.callee("files.get", () => {
    if (!opens) throw Object.assign(new Error("no"), { error: { code: "permission.not_found", message: "no" } });
    return { file: { fileId: "fil_debts" } };
  });
  h.callee("notifications.notify", () => ({}));
  h.callee("tasks.create", () => ({}));
  const start = async (over: Record<string, unknown> = {}): Promise<string> => (await h.call("runs.start", newRun(over), engine)).runId as string;
  const read = (id: string, fail = false): Promise<unknown> =>
    h.engineRun(engine, (ctx) => {
      noteFile(ctx, { runId: id, fileIds: ["fil_debts"] });
      return drive(ctx, id, [{ id: "find", effects: "read" }], async () => {
        if (fail) throw Object.assign(new Error("found SECRET-ROW"), { error: { code: "run.stopped", message: "found SECRET-ROW", retryable: false } });
        return { output: { rows: [{ rowId: "r1_1", Client: "SECRET-ROW" }] } };
      });
    });
  return { h, start, read };
}

test("what a Run read from a file is shown only to somebody who may open the file; an agent also needs all of it open to AI", async () => {
  for (const [who, opens, whole, sees] of [
    [alice, true, false, true],
    [alice, false, true, false],
    [JUNO, true, true, true],
    [JUNO, true, false, false],
    [JUNO, true, null, false],
    [JUNO, false, true, false],
  ] as const) {
    const w = table(opens, whole);
    const id = await w.start();
    await w.read(id);
    const ask = w.h.call("runs.step_io", { runId: id, step: "find" }, who);
    const label = `${who.id} opens ${opens} whole ${whole}`;
    if (sees) assert.match(JSON.stringify(await ask), /SECRET-ROW/, label);
    else await assert.rejects(ask, refused, label);
  }
});

test("a file read by a Run above or below closes the other one", async () => {
  const w = table(false, true);
  for (const reader of ["parent", "child"]) {
    const parent = await w.start();
    const child = await w.start({ parentRun: parent });
    const [read, other] = reader === "parent" ? [parent, child] : [child, parent];
    await w.read(read);
    await w.h.engineRun(engine, (ctx) => drive(ctx, other, [{ id: "x", effects: "read" }], async () => ({ output: {} })));
    await assert.rejects(w.h.call("runs.step_io", { runId: other, step: "x" }, alice), refused, reader);
  }
});

test("the reason of a Run that read a file quotes nothing, and why its step failed is kept from who may not open the file", async () => {
  for (const opens of [true, false]) {
    const w = table(opens, true);
    const id = await w.start();
    await w.read(id, true);
    assert.doesNotMatch(JSON.stringify(await w.h.call("runs.get", { runId: id }, alice)), /SECRET-ROW/);
    assert.doesNotMatch(JSON.stringify(w.h.allEvents), /SECRET-ROW/);
    assert.equal(JSON.stringify(await w.h.call("runs.steps", { runId: id }, alice)).includes("SECRET-ROW"), opens);
  }
});

test("a file is noted once, never for a Run that is not there, and a retry and a replay keep it", async () => {
  const w = table(true, true);
  const id = await w.start();
  await w.read(id, true);
  const again = (await w.h.call("runs.retry", { runId: id }, alice)).runId as string;
  const played = (await w.h.call("runs.replay", { runId: id }, alice)).runId as string;
  await w.h.engineRun(engine, async (ctx) => {
    for (const runId of [id, "run_nobody"]) noteFile(ctx, { runId, fileIds: ["fil_debts"] });
    const noted = (ctx.db.all("SELECT run_id FROM runs_file_reads") as { run_id: string }[]).map((r) => r.run_id);
    assert.deepEqual(noted.sort(), [id, again, played].sort());
  });
});

test("an AI step does not start once the Run read a file that is not fully open to AI", async () => {
  for (const [whole, starts] of [[true, true], [false, false], [null, false]] as const) {
    const w = table(true, whole);
    const id = await w.start();
    const asked: string[] = [];
    await w.h.engineRun(engine, (ctx) => {
      return drive(ctx, id, [{ id: "find", effects: "read" }, { id: "n2", key: "ai", effects: "read" }], async (step) => {
        if (step.id === "find") noteFile(ctx, { runId: id, fileIds: ["fil_debts"] });
        else asked.push(step.id);
        return { output: { rows: ["SECRET-ROW"] } };
      });
    });
    assert.equal(asked.length > 0, starts, `whole ${whole}`);
    const steps = JSON.stringify(await w.h.call("runs.steps", { runId: id }, alice));
    assert.equal(/not fully open to AI/.test(steps), !starts, steps);
  }
});

test("a Run set off by a step of another one, or given again what an older one was given, keeps the files that one read", async () => {
  const w = table(true, false);
  const first = await w.start();
  await w.read(first);
  const second = (await w.h.call("runs.start", newRun(), { ...engine, run: first })).runId as string;
  const tried = await w.start({ given: first });
  const other = await w.start();
  // only Vyre itself says which older Run a start came from
  const named = (await w.h.call("runs.start", newRun({ given: first }), { ...alice, depth: 0 })).runId as string;
  for (const [id, shut] of [[second, true], [tried, true], [other, false], [named, false]] as const) {
    const asked: string[] = [];
    await w.h.engineRun(engine, (ctx) =>
      drive(ctx, id, [{ id: "n1", key: "ai", effects: "read" }], async (step) => {
        asked.push(step.id);
        return { output: { said: "SECRET-ROW" } };
      }),
    );
    assert.equal(asked.length, shut ? 0 : 1, "an AI step in it");
    const ask = w.h.call("runs.step_io", { runId: id, step: "n1" }, JUNO);
    if (shut) await assert.rejects(ask, refused);
    else assert.match(JSON.stringify(await ask), /SECRET-ROW/);
  }
});

/** A Run that read the closed row and took one of two ways, by what the row says. */
async function tookAWay(w: ReturnType<typeof table>, right: boolean, fail = false): Promise<string> {
  const id = await w.start();
  const plan = [{ id: "find", effects: "read" as const }, ...(right ? [{ id: "yes", effects: "read" as const }] : []), { id: "end", effects: "read" as const }];
  await w.h.engineRun(engine, (ctx) => {
    noteFile(ctx, { runId: id, fileIds: ["fil_debts"] });
    return drive(ctx, id, plan, async (step) => {
      if (fail && step.id === (right ? "yes" : "end")) throw Object.assign(new Error("no"), { error: { code: right ? "run.stopped" : "validation.bad_input", message: "no", retryable: false } });
      return { output: {} };
    });
  });
  return id;
}

test("an agent that may not see what a Run read hears whether it worked and not which way it went; a person keeps the steps", async () => {
  for (const fail of [false, true]) {
    const heard: string[] = [];
    for (const right of [true, false]) {
      const w = table(true, false);
      w.h.callee("events.list", () => ({ events: [] }));
      const id = await tookAWay(w, right, fail);
      const steps = await w.h.call("runs.steps", { runId: id }, JUNO);
      assert.deepEqual(steps, { steps: [], closed: true });
      const run = (await w.h.call("runs.get", { runId: id }, JUNO)).run;
      assert.equal(run.status, fail ? "failed" : "succeeded");
      const said = [run.summary, run.errorCode];
      for (const step of ["yes", "no such step"]) said.push(await w.h.call("runs.step_io", { runId: id, step }, JUNO).then(() => "GOT", (e: Error) => e.message));
      for (const fromStep of ["yes", "end", undefined])
        said.push(await w.h.call("runs.retry", { runId: id, ...(fromStep ? { fromStep } : {}) }, JUNO).then(() => "GOT", (e: Error) => e.message));
      for (const cap of ["runs.preview_undo", "runs.undo"]) said.push(await w.h.call(cap, { runId: id }, JUNO).then(() => "GOT", (e: Error) => e.message));
      const ended = w.h.allEvents.filter((e) => e.name === "run.failed" || e.name === "run.succeeded").map((e) => [e.name, e.payload["step"], e.payload["summary"]]);
      heard.push(JSON.stringify([said, ended]));
      const seen = await w.h.call("runs.steps", { runId: id }, alice);
      assert.equal(/"yes"/.test(JSON.stringify(seen.steps)), right, "the person sees the steps");
      assert.equal(seen.closed, undefined);
    }
    assert.equal(heard[0], heard[1], "a right and a wrong guess sound the same");
    assert.doesNotMatch(heard[0]!, /GOT/);
  }
});

test("the steps say it when what the Run read is closed to the person who asks", async () => {
  const w = table(false, true);
  const seen = await w.h.call("runs.steps", { runId: await tookAWay(w, true) }, alice);
  assert.equal(seen.closed, true);
  assert.ok(seen.steps.length > 0);
});

test("an agent still gets the steps of a Run whose files are open to it, and of one that read none", async () => {
  const w = table(true, true);
  for (const id of [await tookAWay(w, true), await w.start()]) {
    const seen = await w.h.call("runs.steps", { runId: id }, JUNO);
    assert.equal(seen.closed, undefined);
  }
  assert.match(JSON.stringify(await w.h.call("runs.steps", { runId: await tookAWay(w, true) }, JUNO)), /"yes"/);
});

test("what a Run waits for is not told once it read a file: it may have been chosen by what the file says", async () => {
  for (const read of [true, false]) {
    const w = table(true, false);
    const id = await w.start();
    await w.h.engineRun(engine, (ctx) => {
      if (read) noteFile(ctx, { runId: id, fileIds: ["fil_debts"] });
      return drive(ctx, id, [{ id: "n1", effects: "read" }], async () => ({ wait: { reason: "background", on: "4471 is right" } }));
    });
    const waits = w.h.allEvents.filter((e) => e.name === "run.waiting");
    assert.equal(waits.length, 1);
    assert.equal(waits[0]!.payload["on"], read ? undefined : "4471 is right");
  }
});

test("a record a run read counts with the fields it read, and with all of them when only the record is known", async () => {
  const t = table(false, false);
  const id = await t.start();
  await t.h.engineRun(engine, async (ctx) => {
    noteLooked(ctx, { runId: id, things: [{ type: "record", id: "rec_dana" }, { type: "record", id: "rec_seen" }] });
    ctx.db.run("INSERT INTO runs_record_reads (run_id, type, record_id, fields) VALUES (?, 'contact', 'rec_dana', ?)", id, JSON.stringify(["phone"]));
    assert.deepEqual(whatItRead(ctx, id).filter((r) => r.type === "record"), [{ type: "record", id: "rec_dana", fields: ["phone"] }, { type: "record", id: "rec_seen", fields: ["*"] }]);
    return drive(ctx, id, [{ id: "n1", effects: "read" }], async () => ({ output: { count: 2 } }));
  });
});

test("what a run was only shown counts for its words, also in the run it sets off, and close neither run", async () => {
  const t = table(false, false);
  const first = await t.start();
  await t.h.engineRun(engine, async (ctx) => noteLooked(ctx, { runId: first, things: [{ type: "file", id: "fil_debts" }, { type: "calendar", id: "cld_own" }, { type: "*", id: null }] }));
  const second = (await t.h.call("runs.start", newRun(), { ...engine, run: first })).runId as string;
  for (const id of [first, second]) {
    await t.h.engineRun(engine, async (ctx) => {
      assert.deepEqual(whatItRead(ctx, id), [{ type: "*", id: null }, { type: "calendar", id: "cld_own" }, { type: "file", id: "fil_debts" }]);
      return drive(ctx, id, [{ id: "n1", effects: "read" }], async () => ({ output: { count: 2 } }));
    });
    assert.match(JSON.stringify(await t.h.call("runs.step_io", { runId: id, step: "n1" }, alice)), /count/);
  }
});

test("a run that starts another one hears how it went, so what the other one read counts for its words too", async () => {
  const t = table(false, false);
  const [first, stranger] = [await t.start(), await t.start()];
  const setOff = async (by: string): Promise<string> => (await t.h.call("runs.start", newRun(), { ...engine, run: by })).runId as string;
  const read = async (id: string): Promise<unknown> => {
    let got: unknown;
    await t.h.engineRun(engine, async (ctx) => void (got = whatItRead(ctx, id)));
    return got;
  };
  const second = await setOff(first);
  const third = await setOff(second);
  // noted after the start, as in a run that waited
  await t.h.engineRun(engine, async (ctx) => noteLooked(ctx, { runId: third, things: [{ type: "file", id: "fil_debts" }] }));
  const file = [{ type: "file", id: "fil_debts" }];
  assert.deepEqual(await read(first), file, "through the one in between");
  assert.deepEqual(await read(await setOff(first)), file, "a run it starts after that takes it along");
  assert.deepEqual(await read(stranger), [], "a run that has nothing to do with it does not");
  assert.deepEqual(await t.h.call("runs.erase", { runId: third, idempotencyKey: "gone" }, engine), { erased: true });
  assert.deepEqual(await read(second), [{ type: "*", id: null }], "what an erased run read is not known, so it counts as closed");
});

test("two runs that read parts of one record count for both parts", async () => {
  const t = table(false, false);
  const first = await t.start();
  const second = (await t.h.call("runs.start", newRun(), { ...engine, run: first })).runId as string;
  await t.h.engineRun(engine, async (ctx) => {
    for (const [id, field] of [[first, "phone"], [second, "email"]] as const) ctx.db.run("INSERT INTO runs_record_reads (run_id, type, record_id, fields) VALUES (?, 'contact', 'rec_dana', ?)", id, JSON.stringify([field]));
    assert.deepEqual(whatItRead(ctx, first), [{ type: "record", id: "rec_dana", fields: ["phone", "email"] }]);
  });
});
