// Real waits (DESIGN-engine-2 part 5): a wait on a command ending says how it ended, a wait carries the agent's own note and hands it back with the result, and both live in the database,
// so a restart in between loses neither.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, engine } from "../fixtures/seed.ts";
import { sweepWaits, wake } from "../handlers/engine.ts";
import { readWait } from "../projections.ts";

const host = { id: "svc_host", kind: "service" as const };
const get = async (h: ReturnType<typeof harness>, id: string): Promise<any> => (await h.call("runs.get", { runId: id }, engine)).run; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: a test reads the untyped JSON of a request body

async function backgroundNode(h: ReturnType<typeof harness>) {
  h.advance(1);
  const n = (await h.call("runs.node.start", { kind: "terminal", name: "A command in the terminal", owner: alice.id, policy: { onLost: "fail" } }, engine)).node;
  await h.call("runs.node.claim", { runId: n.id, holder: "host:a" }, host);
  return n as { id: string; attempt: number };
}

test("a terminal node that ends tells a waiter how it ended: the exit and how long, in the words Vyre wrote", async () => {
  const h = harness();
  const n = await backgroundNode(h);
  await h.call("runs.node.move", { runId: n.id, attempt: n.attempt, holder: "host:a", to: "failed", why: "failed", summary: "It ended with exit 2 after 3 minutes.", error: { code: "terminal.nonzero_exit", message: "x" } }, engine);
  const ended = h.allEvents.filter((e) => e.name === "run.node_ended");
  assert.equal(ended.length, 1);
  assert.deepEqual(Object.keys(ended[0]!.payload).sort(), ["kind", "rootRun", "runId", "summary", "to"]);
  assert.equal((ended[0]!.payload as { summary: string }).summary, "It ended with exit 2 after 3 minutes.");
});

test("a wait on run.node_ended wakes with the exit and the note the agent left, and nothing else of the event", async () => {
  const h = harness();
  const n = await backgroundNode(h);
  const w = await h.call(
    "runs.wait_for",
    { on: { event: "run.node_ended", filter: { runId: n.id } }, timeout: "2h", label: "the build", note: "Building the site. Expect exit 0. If it failed, read the last 40 lines and fix the first error." },
    alice,
  );
  // the note is stored on the wait, in the database: a new process reads the same row
  assert.equal(readWait(h.db, w.runId)?.note, "Building the site. Expect exit 0. If it failed, read the last 40 lines and fix the first error.");
  const woken = await h.engineRun(engine, (ctx) =>
    wake(ctx, { type: "run.node_ended", payload: { runId: n.id, kind: "terminal", to: "failed", summary: "It ended with exit 2 after 3 minutes.", secret: "never copied" } }),
  );
  assert.deepEqual(woken, [w.runId]);
  const done = await get(h, w.runId);
  assert.equal(done.status, "succeeded");
  assert.equal(done.summary, "Matched run.node_ended. It ended with exit 2 after 3 minutes. Your note: Building the site. Expect exit 0. If it failed, read the last 40 lines and fix the first error.");
  assert.ok(!done.summary.includes("never copied"));
});

test("a wait with no note and an event with no words ends as it always did", async () => {
  const h = harness();
  const w = await h.call("runs.wait_for", { on: { event: "record.updated" } }, alice);
  await h.engineRun(engine, (ctx) => wake(ctx, { type: "record.updated", payload: { recordId: "rec_1" } }));
  assert.equal((await get(h, w.runId)).summary, "Matched record.updated.");
});

test("a wait that times out hands the note back too, and the note is cut to what the manifest allows", async () => {
  const h = harness();
  const w = await h.call("runs.wait_for", { on: { event: "run.node_ended", filter: { runId: "run_x" } }, timeout: "1h", label: "the build", note: "Check the logs." }, alice);
  h.advance(2 * 3_600_000);
  await h.engineRun(engine, (ctx) => sweepWaits(ctx));
  assert.equal((await get(h, w.runId)).summary, "Timed out waiting for the build. Your note: Check the logs.");
  await assert.rejects(() => h.call("runs.wait_for", { on: { at: h.now() + 1000 }, note: "x".repeat(601) }, alice));
});

test("a wait on any of several events: the first that matches ends it, and the line event wakes with Vyre's own words and the note", async () => {
  const h = harness();
  const n = await backgroundNode(h);
  const w = await h.call(
    "runs.wait_for",
    {
      on: { any: [{ event: "run.node_ended", filter: { runId: n.id } }, { event: "terminal.line_matched", filter: { runId: n.id } }] },
      label: "the server",
      note: "Starting the dev server. When the line comes, open the page.",
    },
    alice,
  );
  assert.deepEqual(await h.engineRun(engine, (ctx) => wake(ctx, { type: "terminal.line_matched", payload: { runId: "run_other", terminalId: "trm_1" } })), []);
  assert.deepEqual(await h.engineRun(engine, (ctx) => wake(ctx, { type: "terminal.command_finished", payload: { runId: n.id } })), [], "an event of another name");
  assert.equal((await get(h, w.runId)).status, "waiting");
  const woken = await h.engineRun(engine, (ctx) =>
    wake(ctx, { type: "terminal.line_matched", payload: { runId: n.id, terminalId: "trm_1", summary: "A line with the words you waited for appeared. Read it with terminal_read." } }),
  );
  assert.deepEqual(woken, [w.runId]);
  assert.equal(
    (await get(h, w.runId)).summary,
    "Matched terminal.line_matched. A line with the words you waited for appeared. Read it with terminal_read. Your note: Starting the dev server. When the line comes, open the page.",
  );
});

test("a wait on any of several events can be ended by the other one too, and an empty list is refused", async () => {
  const h = harness();
  const w = await h.call("runs.wait_for", { on: { any: [{ event: "a.one" }, { event: "b.two" }] } }, alice);
  assert.deepEqual(await h.engineRun(engine, (ctx) => wake(ctx, { type: "b.two", payload: {} })), [w.runId]);
  await assert.rejects(() => h.call("runs.wait_for", { on: { any: [] } }, alice));
});
