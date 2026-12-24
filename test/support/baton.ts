// What the baton tests share (tasks.baton.live, .agents.live, .takeover.live): the owner, Bea and Cal on a booted server, and what each of them sees.
import assert from "node:assert/strict";
import { connect } from "./live.ts";
import type { boot } from "./live.ts";
import { as, join } from "./people.ts";
import type { Caller } from "./people.ts";

export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export type D = Awaited<ReturnType<typeof boot>>;
export const ok = (r: { status: number; data: Json }, what: string): Json => {
  assert.equal(r.status, 200, `${what}: ${JSON.stringify(r.data)}`);
  return r.data;
};
export const pump = async (d: D): Promise<void> => {
  await d.hooks?.pump?.();
  await d.hooks?.pump?.();
};
export const needs = async (P: Caller): Promise<Json[]> =>
  ok(await P("tasks.needs_you", {}), "needs_you").items.filter((i: Json) => i.yourTurn === true);
export const count = async (P: Caller): Promise<number> => ok(await P("tasks.count_needs_you", {}), "count").count;
export const titles = async (P: Caller): Promise<string[]> =>
  ok(await P("notifications.list", { limit: 50 }), "notifications.list").notifications.map((n: Json) => n.title);

export async function people(d: D): Promise<{ O: Caller; B: Caller; C: Caller; o: string; b: string; c: string }> {
  await connect(d);
  const O = as(d, d.token!);
  // the person behind the daemon's token: whoever a task they make says made it
  const probe = ok(
    await O("tasks.create", { title: "Who am I", assigned: { kind: "group", id: "grp_nobody" } }),
    "probe",
  ).task;
  const o = probe.createdBy as string;
  ok(await O("tasks.delete", { taskId: probe.id }), "delete probe");
  const bea = await join(d, O, "Member", "bea", "Bea Baker");
  const cal = await join(d, O, "Member", "cal", "Cal Cruz");
  return { O, B: as(d, bea.token), C: as(d, cal.token), o, b: bea.id, c: cal.id };
}
