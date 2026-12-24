// The goal's budget card (made by the budget door) is pressed Done only by the person it is assigned to, in their own name: an agent acting for them, another member, an agent with nobody behind it and a service are
// refused with "Only the goal's owner can raise its budget." (raising a spend cap is money, and goals.update holds it for an agent). The event of the move says who made it, so goals can raise on the owner's press only.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { NOW, bot, cara, owner } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

function world(): Harness {
  const h = harness();
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  h.callee("threads.members.add", () => ({}));
  h.callee("threads.add_agent", () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone" } }));
  return h;
}
const card = (h: Harness, notes: Record<string, string> = { "goal.raise_to": "100000" }) =>
  h
    .call(
      "tasks.create",
      { kind: "unblock", title: "Budget used: Brief", summary: "Mira has used the $0.05 set for this goal. Raise it to $0.10?", assigned: { kind: "person", id: owner.id }, notes, idempotencyKey: `card-${Math.random()}` },
      { id: "svc_host", kind: "service" },
    )
    .then((r) => r.task.id as string);
const done = (h: Harness, taskId: string, who: { id: string; kind: "person" | "agent" | "service"; actingFor?: string }) =>
  h.call("tasks.transition", { taskId, to: "done" }, who);
const refused = (e: unknown): boolean => reasonOf(e) === "budget_owner_only" || reasonOf(e) === "wrong_actor" || /not_found|no_grant/.test(String((e as { error?: { code?: string } })?.error?.code));

test("the owner's own press moves the card to done, and the event says who made the move", async () => {
  const h = world();
  const id = await card(h);
  await done(h, id, { id: owner.id, kind: "person" });
  assert.equal(findTask(h.db, id)!.state, "done");
  const moved = h.events.filter((e) => e.name === "task.transitioned" || e.name === "task.completed").map((e) => e.payload["movedBy"]);
  assert.deepEqual(moved, [{ id: owner.id, kind: "person" }, { id: owner.id, kind: "person" }]);
});

test("an agent acting for the owner, an agent with nobody behind it and another member are refused, and the card stays open", async () => {
  const h = world();
  const id = await card(h);
  for (const who of [
    { id: bot.id, kind: "agent" as const, actingFor: owner.id },
    { id: bot.id, kind: "agent" as const },
    { id: cara.id, kind: "person" as const },
  ])
    await assert.rejects(done(h, id, who), refused, JSON.stringify(who));
  assert.equal(findTask(h.db, id)!.state, "todo", "nothing moved");
});

test("the refusal says why when the caller could otherwise act", async () => {
  const h = world();
  const id = await card(h);
  await assert.rejects(
    done(h, id, { id: bot.id, kind: "agent", actingFor: owner.id }),
    (e: { error?: { message?: string } }) => /Only the goal's owner can raise its budget/.test(String(e.error?.message)),
  );
});

test("a card that is not a budget card moves as any task does, for the agent acting for its person", async () => {
  const h = world();
  const id = await card(h, {});
  await done(h, id, { id: bot.id, kind: "agent", actingFor: owner.id });
  assert.equal(findTask(h.db, id)!.state, "done", "the budget rule does not touch it");
});

test("a move the owner approved when the Gate held it goes through, and the event says who approved it; one someone else approved does not", async () => {
  const h = world();
  const id = await card(h);
  await assert.rejects(
    done(h, id, { id: bot.id, kind: "agent", actingFor: owner.id, approvedBy: cara.id } as never),
    refused,
    "another member's yes is not the owner's",
  );
  assert.equal(findTask(h.db, id)!.state, "todo");
  await done(h, id, { id: bot.id, kind: "agent", actingFor: owner.id, approvedBy: owner.id } as never);
  assert.equal(findTask(h.db, id)!.state, "done");
  const moved = h.events.filter((e) => e.name === "task.completed").map((e) => e.payload["movedBy"]);
  assert.deepEqual(moved, [{ id: bot.id, kind: "agent", actingFor: owner.id, approvedBy: owner.id }]);
});

test("the goal.* notes belong to the goals module: nobody else writes, overwrites or removes them, on the card or on any task", async () => {
  const h = world();
  const id = await card(h);
  for (const who of [
    { id: owner.id, kind: "person" as const },
    { id: bot.id, kind: "agent" as const, actingFor: owner.id },
    { id: cara.id, kind: "person" as const },
  ]) {
    await assert.rejects(
      h.call("tasks.working_notes.set", { taskId: id, key: "goal.raise_to", value: "50000000" }, who),
      (e: unknown) => reasonOf(e) !== "x" && /field_locked|not_found|no_grant/.test(String((e as { error?: { code?: string } })?.error?.code)),
      JSON.stringify(who),
    );
    await assert.rejects(h.call("tasks.working_notes.delete", { taskId: id, key: "goal.raise_to" }, who), (e: unknown) => /field_locked|not_found|no_grant/.test(String((e as { error?: { code?: string } })?.error?.code)));
  }
  assert.equal(findTask(h.db, id)!.workingNotes["goal.raise_to"], "100000", "the note is as the goals module made it");
  // a task made by a person or an agent does not take goal.* notes from its input; one made by a goals capability, or by the server, does
  const make = (who: object) =>
    h.call("tasks.create", { kind: "unblock", title: "x", summary: "x", assigned: { kind: "person", id: owner.id }, notes: { "goal.id": "gol_x", brief: "kept" }, idempotencyKey: `n-${Math.random()}` }, who as never).then((r) => Object.fromEntries(Object.entries(findTask(h.db, r.task.id as string)!.workingNotes).filter(([k]) => !k.startsWith("baton."))));
  assert.deepEqual(await make({ id: owner.id, kind: "person" }), { brief: "kept" });
  assert.deepEqual(await make({ id: bot.id, kind: "agent", actingFor: owner.id }), { brief: "kept" });
  assert.deepEqual(await make({ id: owner.id, kind: "person", callerCap: "goals.create" }), { "goal.id": "gol_x", brief: "kept" });
  assert.deepEqual(await make({ id: "svc_host", kind: "service" }), { "goal.id": "gol_x", brief: "kept" });
});

test("a call made in the owner's name by a program or by the server is not the owner's press: the card stays open", async () => {
  const h = world();
  const id = await card(h);
  for (const origin of ["mcp", "automation", "engine", "schedule", "api"])
    await assert.rejects(
      done(h, id, { id: owner.id, kind: "person", origin } as never),
      (e: unknown) => reasonOf(e) === "budget_owner_only",
      origin,
    );
  assert.equal(findTask(h.db, id)!.state, "todo", "nothing moved");
});

test("the owner's own press saved while offline counts", async () => {
  const h = world();
  const id = await card(h);
  await done(h, id, { id: owner.id, kind: "person", origin: "sync" } as never);
  assert.equal(findTask(h.db, id)!.state, "done");
});

test("nobody but the server rewrites the card or gives it to somebody else, so the owner agrees to what the goal asked", async () => {
  const h = world();
  const id = await card(h);
  const before = JSON.stringify(findTask(h.db, id));
  const mine = { id: owner.id, kind: "person" as const };
  // the owner is an admin of the Space as well, so nothing else refuses them these
  for (const change of [{ title: "Nothing to pay" }, { summary: "Nothing to pay. Press Done." }, { why: "Free" }, { blocks: [] }, { labels: ["paid"] }])
    await assert.rejects(h.call("tasks.update", { taskId: id, ...change }, mine), (e: unknown) => reasonOf(e) === "budget_card", JSON.stringify(change));
  const cap = (name: string, input: object): Promise<unknown> => h.call(name, { taskId: id, ...input }, mine);
  await assert.rejects(cap("tasks.assign", { slot: "assigned", to: { kind: "person", id: cara.id } }), (e: unknown) => reasonOf(e) === "budget_card");
  await assert.rejects(cap("tasks.delegate", { to: { kind: "person", id: cara.id } }), (e: unknown) => reasonOf(e) === "budget_card");
  await assert.rejects(cap("tasks.escalate", { reason: "away" }), (e: unknown) => reasonOf(e) === "budget_card");
  assert.equal(JSON.stringify(findTask(h.db, id)), before, "nothing changed");
  // the server still corrects its own card, and the owner may still put it off
  await h.call("tasks.update", { taskId: id, summary: "Raise it to $0.20?" }, { id: "svc_host", kind: "service" });
  assert.equal(findTask(h.db, id)!.summary, "Raise it to $0.20?");
  await cap("tasks.snooze", { until: NOW + 3_600_000 });
});

test("a card its owner said No to is opened again only by them: an agent or an admin does not undo the No", async () => {
  const h = world();
  // the card is Cara's, so the owner of the Space is somebody else with every right on it
  const id = await h
    .call("tasks.create", { kind: "unblock", title: "Budget used: Brief", summary: "Raise it?", assigned: { kind: "person", id: cara.id }, notes: { "goal.raise_to": "100000" }, idempotencyKey: "cara" }, { id: "svc_host", kind: "service" })
    .then((r) => r.task.id as string);
  const move = (to: string, who: object): Promise<unknown> => h.call("tasks.transition", { taskId: id, to }, who as never);
  await move("canceled", { id: cara.id, kind: "person" });
  for (const who of [{ id: owner.id, kind: "person" }, { id: bot.id, kind: "agent", actingFor: cara.id }, { id: cara.id, kind: "person", origin: "mcp" }])
    await assert.rejects(move("todo", who), refused, JSON.stringify(who));
  assert.equal(findTask(h.db, id)!.state, "canceled");
  await move("todo", { id: cara.id, kind: "person" });
  assert.equal(findTask(h.db, id)!.state, "todo");
});
