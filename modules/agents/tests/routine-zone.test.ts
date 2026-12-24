// A routine keeps its hour in the person's own zone: the zone is stored with it, the wake gets exactly that, and a clock change moves neither. A routine saved before zones is UTC and stays at its moment.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { markRoutineRan, routineBy } from "../projections.ts";
import { reconcileWakes } from "../routine-wake.ts";
import { missedAfterFirst } from "../routine-told.ts";
import { nextRun, nextRuns } from "../../../lib/routine-cron.ts";

interface Saved { routineId: string; tz: string | null; nextRunAt: number | null }
interface Out { agent: { agentId: string }; routine: Saved; routines: Saved[] }
const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Record<string, unknown>) => Promise<Out>>;
const NY = "America/New_York";
let n = 0;
const at = (iso: string): number => Date.parse(iso);
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString().slice(0, 16));
async function agentOf(hn: Harness): Promise<string> {
  return (await h["agents.create"]!(hn.ctx, { name: `Zoner${++n}`, role: "Says hi.", idempotencyKey: `z${n}` })).agent.agentId;
}
const save = async (hn: Harness, agentId: string, over: Record<string, unknown> = {}) =>
  (await h["agents.routine.save"]!(hn.ctx, { agentId, title: "Digest", cron: "0 9 * * 1", prompt: "Say hi.", idempotencyKey: `s${++n}`, ...over })).routine;
const wake = (hn: Harness) => [...hn.world.wakes.values()][0]!;

test("Monday at 9 in New York is 9 there before and after the clocks change, in March and in November", () => {
  // the clocks go forward on 14 March 2027 and back on 7 November 2027
  assert.deepEqual(nextRuns("0 9 * * 1", at("2027-03-05T00:00Z"), 3, NY).map(iso), ["2027-03-08T14:00", "2027-03-15T13:00", "2027-03-22T13:00"]);
  assert.deepEqual(nextRuns("0 9 * * 1", at("2027-10-29T00:00Z"), 3, NY).map(iso), ["2027-11-01T13:00", "2027-11-08T14:00", "2027-11-15T14:00"]);
});

test("a time that does not exist that day runs once, at the first moment after the gap; one that comes twice runs once", () => {
  assert.deepEqual(nextRuns("30 2 * * *", at("2027-03-13T12:00Z"), 3, NY).map(iso), ["2027-03-14T07:00", "2027-03-15T06:30", "2027-03-16T06:30"]);
  assert.deepEqual(nextRuns("30 1 * * *", at("2027-11-06T12:00Z"), 3, NY).map(iso), ["2027-11-07T05:30", "2027-11-08T06:30", "2027-11-09T06:30"]);
});

test("without a zone the time is UTC, as it always was", () => {
  assert.equal(iso(nextRun("0 9 * * 1", at("2027-03-13T00:00Z"))), "2027-03-15T09:00");
});

test("the zone is stored, shown back, and the wake gets exactly that zone", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  const r = await save(hn, agentId, { tz: NY });
  assert.equal(r.tz, NY);
  assert.equal(routineBy(hn.db, r.routineId)?.tz, NY);
  assert.deepEqual(wake(hn).when, { cron: "0 9 * * 1", tz: NY });
  const listed = (await h["agents.routines.list"]!(hn.ctx, { agentId })).routines;
  assert.equal(listed[0]?.tz, NY);
});

test("a change that names no zone keeps the one it has; one that names another moves the wake", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  const r = await save(hn, agentId, { tz: NY });
  assert.equal((await save(hn, agentId, { routineId: r.routineId, cron: "0 10 * * 1" })).tz, NY);
  assert.deepEqual(wake(hn).when, { cron: "0 10 * * 1", tz: NY });
  await save(hn, agentId, { routineId: r.routineId, cron: "0 10 * * 1", tz: "Asia/Bangkok" });
  assert.deepEqual(wake(hn).when, { cron: "0 10 * * 1", tz: "Asia/Bangkok" });
  assert.equal(hn.world.wakes.size, 1, "the same wake");
});

test("a zone nobody knows is refused and nothing is saved; a watcher has no zone", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  for (const tz of ["Mars/Olympus", "", "+05:00"]) await assert.rejects(save(hn, agentId, { tz }), /time zone/i, tz);
  assert.equal(hn.world.wakes.size, 0);
  assert.deepEqual((await h["agents.routines.list"]!(hn.ctx, { agentId })).routines, []);
});

test("a routine from before zones stays at its moment: the reconcile touches nothing, and the wake stays UTC", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  const r = await save(hn, agentId);
  hn.db.run("UPDATE agents_routine SET tz = NULL WHERE id = ?", r.routineId);
  const before = { ...routineBy(hn.db, r.routineId)! };
  assert.equal(before.tz, "UTC");
  assert.deepEqual(await reconcileWakes(hn.ctx), []);
  assert.deepEqual(routineBy(hn.db, r.routineId), before);
  assert.deepEqual(wake(hn).when, { cron: "0 9 * * 1", tz: "UTC" });
});

test("a stop between the wake and the row: the reconcile brings the wake back to the zone of the row", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  const r = await save(hn, agentId, { tz: NY });
  wake(hn).when = { cron: "0 9 * * 1", tz: "Asia/Bangkok" };
  assert.deepEqual(await reconcileWakes(hn.ctx), [r.routineId]);
  assert.deepEqual(wake(hn).when, { cron: "0 9 * * 1", tz: NY });
});

test("after a run the next time is read in the routine's zone, and so is what a stopped server missed", async () => {
  const hn = harness();
  const agentId = await agentOf(hn);
  const r = await save(hn, agentId, { tz: NY });
  assert.equal(iso(markRoutineRan(hn.db, r.routineId, at("2027-03-08T14:00Z"))!.nextRunAt!), "2027-03-15T13:00");
  // due on the 8th, the server is back on the 15th at 13:30 UTC: 9:30 in New York, so one more came due; on a UTC clock none would have
  assert.equal(missedAfterFirst("0 9 * * 1", at("2027-03-08T14:00Z"), at("2027-03-15T13:30Z"), NY), 1);
  assert.equal(missedAfterFirst("0 9 * * 1", at("2027-03-08T14:00Z"), at("2027-03-15T12:30Z"), NY), 0);
});
