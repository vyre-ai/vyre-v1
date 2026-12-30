// A start the server was stopped in may be made again with the same key: it left the whole Run or nothing, and the second try answers the same Run. Without this a routine whose start was cut off is refused and loses its day.
import test from "node:test";
import assert from "node:assert/strict";
import { createIdempotency } from "../../../kernel/src/idempotency/index.ts";
import { registry } from "../../../generated/registry.ts";
import { harness } from "../fixtures/db.ts";
import { alice, engine } from "../fixtures/seed.ts";

const input = {
  kind: "routine",
  name: "Greet",
  owner: alice.id,
  trigger: { messageId: "msg_a1b2c3", threadId: "thr_a1b2c3" },
  read: { type: "contact", recordId: "rec_1", fields: ["name"] },
  idempotencyKey: "routine:one:day",
};
const count = (h: ReturnType<typeof harness>, table: string): number =>
  (h.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const TABLES = ["runs_items", "runs_trigger", "runs_reads", "runs_idem"];

for (const table of TABLES) {
  test(`a start stopped before it wrote ${table} leaves nothing behind, and is made whole by the next try`, async () => {
    const h = harness();
    h.sqlite.exec(`CREATE TRIGGER stop_here BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
    await assert.rejects(h.call("runs.start", input, engine), /stopped/);
    for (const t of TABLES) assert.equal(count(h, t), 0, t);
    h.sqlite.exec("DROP TRIGGER stop_here");
    const { runId } = await h.call("runs.start", input, engine);
    assert.equal((await h.call("runs.start", input, engine)).runId, runId);
    for (const t of TABLES) assert.equal(count(h, t), 1, t);
  });
}

test("a start whose answer was lost is asked again through the repeat rule: the same Run, begun once", async () => {
  const h = harness();
  const def = registry.capabilities.find((c) => c.name === "runs.start") as { dedupesByKey?: boolean };
  const store = new Map<string, { hash: string; result: unknown }>();
  const idem = createIdempotency({
    get: (k) => store.get(k) ?? null,
    put: (k, _p, _c, rec) => void (store.has(k) || store.set(k, rec as never)),
    settle: (k, _p, _c, rec) => void store.set(k, rec as never),
    release: (k) => void store.delete(k),
  });
  const ask = (answerIsLost: boolean): Promise<{ runId: string }> =>
    idem.once(
      engine.id,
      "runs.start",
      input.idempotencyKey,
      input,
      async (began) => {
        began?.();
        const r = await h.call("runs.start", input, engine);
        if (answerIsLost) throw new Error("the server stopped");
        return r;
      },
      undefined,
      { dedupesByKey: def.dedupesByKey === true },
    );
  await assert.rejects(ask(true), /the server stopped/);
  const { runId } = await ask(false);
  assert.equal((await ask(false)).runId, runId);
  assert.equal(count(h, "runs_items"), 1);
  assert.equal(h.allEvents.filter((e) => e.name === "run.started").length, 1);
});

test("a Run that is there under its key's own id, without the key beside it, is answered and not begun afresh", async () => {
  const h = harness();
  const { runId } = await h.call("runs.start", input, engine);
  await h.call("runs.finish", { runId, status: "succeeded" }, engine);
  h.sqlite.exec("DELETE FROM runs_idem"); // an older Vyre was stopped here, or the row came from another computer of the same person
  assert.equal((await h.call("runs.start", input, engine)).runId, runId);
  assert.equal((await h.call("runs.get", { runId }, engine)).run.status, "succeeded");
});

test("a Run an alarm started keeps which mail or which server check woke it, and reads it back", async () => {
  const h = harness();
  for (const [n, trigger] of [{ mailboxId: "mbx_a1b2c3", mailId: "eml_a1b2c3" }, { check: "backups" }].entries()) {
    const { runId } = await h.call("runs.start", { kind: "routine", name: "Alarm", owner: alice.id, trigger, idempotencyKey: "alarm:" + n }, engine);
    assert.deepEqual((await h.call("runs.get", { runId }, engine)).run.trigger, trigger);
  }
});
