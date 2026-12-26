// On a booted daemon: an automation that fails leaves its owner one task that stays open. It counts the failures, leads to the latest run, and closes itself when the automation runs through again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, call, connect, seededDir, waitFor } from "./support/live.ts";
import { join } from "./member-key-kit.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test("one failure task per automation: it stays open, counts, and closes itself on the next good run", async () => {
  const dir = seededDir();
  const d = await boot(dir, null);
  let n = 0;
  const ok = async (cap: string, input: Json): Promise<Json> => {
    const r = await call(d, cap, { ...input, idempotencyKey: `failed-task-${n++}` });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const pump = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await d.hooks!.pump?.();
  };
  try {
    await connect(d);
    const contact = async (): Promise<string> => (await ok("records.create", { type: "contact", fields: { name: "Someone" } })).record.id;
    const writes = (recordId: string): Json => ({ triggers: [{ key: "manual" }], nodes: [{ id: "n1", key: "records.update", input: { type: "contact", recordId, patch: { name: "x" } } }] });
    const gone = await contact();
    const made = await ok("automations.create", { name: "Nightly tidy", definition: writes(gone) });
    const automationId = made.automation.id as string;
    await ok("automations.set_enabled", { automationId, enabled: true });
    await ok("records.delete", { recordId: gone, type: "contact" });
    // a task that only claims to be the failure task: nobody but the run engine can mark one
    const posing = (await ok("tasks.create", { title: "Mine", kind: "unblock", assigned: { kind: "person", id: made.automation.ownerId }, notes: { "run.failed": automationId } })).task.id as string;

    const all = async (): Promise<Json[]> => (await ok("tasks.list", { scope: "all" })).tasks.filter((t: Json) => t.title === "Nightly tidy failed");
    const run = async (status: string): Promise<string> => {
      const { runId } = await ok("automations.run", { automationId });
      await waitFor(async () => {
        await pump();
        return (await ok("runs.get", { runId })).run.status === status ? true : null;
      });
      await pump();
      return runId;
    };

    const first = await run("failed");
    let tasks = await all();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].state, "todo", "it stays open after the run ended");
    assert.equal(tasks[0].source.id, first);
    // Needs you hands the screen the mark that names the automation: it is what the Open button follows
    const waiting = (await ok("tasks.needs_you", {})).items.map((i: Json) => i.task).find((t: Json) => t.id === tasks[0].id);
    assert.equal(waiting?.workingNotes["run.failed"], automationId);

    const second = await run("failed");
    tasks = await all();
    assert.equal(tasks.length, 1, "one task for the automation, not one per failure");
    assert.equal(tasks[0].state, "todo");
    assert.equal(tasks[0].source.id, second, "it leads to the latest run");
    assert.match(tasks[0].summary, /Failed 2 times, last \w{3} \d{1,2} \w{3,4},? \d{2}:\d{2}\./);
    assert.equal((await ok("tasks.get", { taskId: posing })).task.summary, undefined, "the posing task was left alone");

    const fine = await contact();
    await ok("automations.update", { automationId, definition: writes(fine) });
    await run("succeeded");
    await waitFor(async () => {
      await pump();
      return (await ok("tasks.get", { taskId: tasks[0].id })).task.state === "canceled" ? true : null;
    });
    assert.match((await ok("tasks.get", { taskId: tasks[0].id })).task.workingNotes.withdrawn, /ran through again/);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A booted daemon with a way to make an automation, run it to its end and read the tasks that say it failed. */
const world = async () => {
  const dir = seededDir();
  const d = await boot(dir, null);
  await connect(d);
  let n = 0;
  const ok = async (cap: string, input: Json = {}): Promise<Json> => {
    const r = await call(d, cap, { ...input, idempotencyKey: `failed-more-${n++}` });
    assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const pump = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await d.hooks!.pump?.();
  };
  return {
    d,
    ok,
    make: async (name: string, definition: Json): Promise<string> => {
      const automationId = (await ok("automations.create", { name, definition })).automation.id as string;
      await ok("automations.set_enabled", { automationId, enabled: true });
      return automationId;
    },
    run: async (automationId: string): Promise<string> => {
      const { runId } = await ok("automations.run", { automationId });
      const status = await waitFor(async () => {
        await pump();
        const s = (await ok("runs.get", { runId })).run.status;
        return ["failed", "succeeded", "stopped"].includes(s) ? s : null;
      });
      await pump();
      return status;
    },
    open: async (name: string): Promise<Json[]> => {
      const found = (await ok("tasks.list", { scope: "all" })).tasks.filter((t: Json) => t.title === `${name} failed` && !["done", "canceled"].includes(t.state));
      return Promise.all(found.map(async (t: Json) => (await ok("tasks.get", { taskId: t.id })).task));
    },
    end: async (): Promise<void> => {
      await d.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
};

const lanes = (waitFor: string, bad: string): Json => ({
  triggers: [{ key: "manual" }],
  start: ["par"],
  nodes: [
    { id: "par", key: "parallel", input: { waitFor, branches: ["bad", "good"] }, branches: [{ label: "Bad", to: "bad" }, { label: "Good", to: "good" }], next: ["join"] },
    { id: "good", key: "records.create", input: { type: "note_board", fields: { title: "G" } }, next: ["join"] },
    { id: "bad", key: "stop", input: { outcome: bad, message: "Bad lane broke." }, next: ["join"] },
    { id: "join", key: "records.create", input: { type: "note_board", fields: { title: "J" } } },
  ],
});

test("a branch inside an automation files no failure of its own: the automation as a whole says whether it failed, and why", async () => {
  const w = await world();
  try {
    const all = await w.make("Needs both", lanes("all", "failed"));
    assert.equal(await w.run(all), "failed");
    const tasks = await w.open("Needs both");
    assert.equal(tasks.length, 1);
    assert.doesNotMatch(tasks[0].summary, /Failed \d+ times/, "one failure counts once");
    assert.match(tasks[0].summary, /Bad lane broke\./, "the reason the branch gave is kept");

    const any = await w.make("Needs one", lanes("any", "failed"));
    assert.equal(await w.run(any), "succeeded");
    assert.equal((await w.open("Needs one")).length, 0, "it went through, so nothing says it failed");
  } finally {
    await w.end();
  }
});

test("a new owner hears about failures, nobody gets a pile, and a good run closes every one", async () => {
  const w = await world();
  try {
    const maya = await join(w.d, "maya", "maya@example.com");
    const stop = (outcome: string): Json => ({ triggers: [{ key: "manual" }], nodes: [{ id: "n1", key: "stop", input: { outcome, message: "It broke." } }] });
    const automationId = await w.make("Moved", stop("failed"));
    await w.run(automationId);
    const before = (await w.open("Moved"))[0].assigned.id as string;
    await w.ok("automations.promote", { automationId, confirm: true });
    await w.ok("automations.set_owner", { automationId, ownerId: maya.personId });
    for (let i = 0; i < 3; i++) await w.run(automationId);

    const tasks = await w.open("Moved");
    const of = (id: string): Json[] => tasks.filter((t: Json) => t.assigned.id === id);
    assert.equal(of(maya.personId).length, 1, "the new owner has one task");
    assert.match(of(maya.personId)[0].summary, /Failed 3 times/);
    assert.ok(of(before).length <= 1, `the earlier owner has no pile: ${of(before).length}`);

    await w.ok("automations.update", { automationId, definition: stop("succeeded") });
    await w.run(automationId);
    assert.deepEqual((await w.open("Moved")).map((t: Json) => t.assigned.id), [], "all closed");
  } finally {
    await w.end();
  }
});
