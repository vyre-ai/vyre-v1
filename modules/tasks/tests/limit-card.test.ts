// The question about a used-up limit (engine/handlers/spend-card.ts, note engine.limit) spends money when it is answered. Only a person's own press answers it. An agent, a program or a yes given for an agent never
// does, and nobody rewrites it, hands it on or takes it away. The engine makes it in the name of whoever wrote, and still takes it away itself when the limit was raised.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { bot, cara, owner } from "../fixtures/seed.ts";
import { LIMIT_NOTE, askableTask } from "../handlers/state.ts";
import { askChecks } from "../impl.ts";
import { findTask } from "../projections.ts";

const mine = { id: owner.id, kind: "person" as const };
const agent = { id: bot.id, kind: "agent" as const, actingFor: owner.id };
const engine = { ...mine, callerModule: "engine" };
const codeOf = (e: unknown): string => String((e as { error?: { code?: string } })?.error?.code);
const isLimit = (e: unknown): boolean => reasonOf(e) === "limit_card";

async function world(who: object = engine): Promise<{ h: Harness; id: string; state: () => string; move: (to: string, by: object) => Promise<unknown> }> {
  const h = harness();
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  for (const cap of ["threads.members.add", "threads.add_agent"]) h.callee(cap, () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone" } }));
  const made = await h.call(
    "tasks.create",
    { kind: "unblock", title: "Mira hit its daily limit", summary: "Raise it?", assigned: { kind: "person", id: owner.id }, notes: { [LIMIT_NOTE]: "agent:agt_x:day", brief: "kept" }, idempotencyKey: "limit" },
    who as never,
  );
  const id = made.task.id as string;
  return { h, id, state: () => findTask(h.db, id)!.state, move: (to, by) => h.call("tasks.transition", { taskId: id, to }, by as never) };
}

test("the person's own press answers it", async () => {
  for (const to of ["done", "canceled"]) {
    const w = await world();
    await w.move(to, mine);
    assert.equal(w.state(), to);
  }
});

test("an agent, a program and a yes given for an agent do not answer it", async () => {
  const w = await world();
  for (const by of [agent, { ...agent, approvedBy: owner.id }, { ...mine, approvedBy: owner.id }, { ...mine, origin: "mcp" }, { ...mine, origin: "automation" }])
    for (const to of ["done", "canceled"]) await assert.rejects(w.move(to, by), (e: unknown) => isLimit(e) || reasonOf(e) === "held_act", `${JSON.stringify(by)} ${to}`);
  assert.equal(w.state(), "todo");
});

test("nobody is asked for a yes about it, and only who sees it learns why", async () => {
  const w = await world();
  const ask = (by: typeof mine | typeof agent | { id: string; kind: "person" }): void => askableTask(w.h.ctxFor("tasks.act", by as never), { taskId: w.id });
  assert.throws(() => ask(agent), isLimit);
  assert.doesNotThrow(() => ask({ id: cara.id, kind: "person" }), "a stranger is told nothing here");
});

test("an agent is refused before anybody is asked for a yes, whichever way it tries", async () => {
  const w = await world();
  const tries = ["act", "transition", "update", "delete", "archive", "snooze", "assign", "delegate", "dependencies.add"].map((n) => `tasks.${n}`);
  for (const cap of tries) assert.throws(() => askChecks[cap]?.(w.h.ctxFor(cap, agent as never), { taskId: w.id }), isLimit, cap);
});

test("only a person's own press deletes it, puts it away or puts it off", async () => {
  for (const [cap, more] of [["tasks.delete", {}], ["tasks.archive", { why: "old" }], ["tasks.snooze", { until: 9_999_999_999_999 }]] as const) {
    const w = await world();
    const go = (by: object): Promise<unknown> => w.h.call(cap, { taskId: w.id, ...more }, by as never);
    for (const by of [{ ...agent, approvedBy: owner.id }, { ...mine, approvedBy: owner.id }, { ...mine, origin: "mcp" }]) await assert.rejects(go(by), isLimit, `${cap} ${JSON.stringify(by)}`);
    await go(mine);
  }
});

test("the engine takes it away in the name of somebody who was not asked, never when it only passes the call on", async () => {
  const w = await world();
  const away = (by: object): Promise<unknown> => w.h.call("tasks.withdraw", { taskId: w.id, note: "The limit was changed." }, by as never);
  await assert.rejects(away({ id: cara.id, kind: "person", callerModule: "engine", forwarded: true }));
  assert.equal(w.state(), "todo");
  await away({ id: cara.id, kind: "person", callerModule: "engine" });
  assert.equal(w.state(), "canceled");
});

test("an answered question stays answered", async () => {
  const w = await world();
  await w.move("canceled", mine);
  await assert.rejects(w.move("todo", mine), (e: unknown) => reasonOf(e) === "closed");
  assert.equal(w.state(), "canceled");
});

test("nobody rewrites it, hands it on or takes it away; the engine still takes it away", async () => {
  const w = await world();
  const before = JSON.stringify(findTask(w.h.db, w.id));
  const cap = (name: string, input: object, by: object = mine): Promise<unknown> => w.h.call(name, { taskId: w.id, ...input }, by as never);
  await assert.rejects(cap("tasks.update", { title: "Nothing to pay" }), isLimit);
  await assert.rejects(cap("tasks.assign", { slot: "assigned", to: { kind: "person", id: cara.id } }), isLimit);
  await assert.rejects(cap("tasks.delegate", { to: { kind: "person", id: cara.id } }), isLimit);
  await assert.rejects(cap("tasks.escalate", { reason: "away" }), isLimit);
  await assert.rejects(cap("tasks.withdraw", { note: "x" }, agent), (e: unknown) => reasonOf(e) === "held_act");
  for (const by of [mine, agent]) {
    await assert.rejects(cap("tasks.working_notes.set", { key: LIMIT_NOTE, value: "x" }, by), (e: unknown) => codeOf(e) === "validation.field_locked");
    await assert.rejects(cap("tasks.working_notes.delete", { key: LIMIT_NOTE }, by), (e: unknown) => codeOf(e) === "validation.field_locked");
  }
  assert.equal(JSON.stringify(findTask(w.h.db, w.id)), before, "nothing changed");
  await cap("tasks.withdraw", { note: "raised" }, engine);
  assert.equal(w.state(), "canceled");
});

test("nobody else makes a question that looks like it", async () => {
  for (const by of [mine, agent])
    await assert.rejects(world(by), (e: unknown) => codeOf(e) === "validation.field_locked", JSON.stringify(by));
});
