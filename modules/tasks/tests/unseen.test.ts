// A task that waits for somebody who never saw it (design part 5): reminded once, then whoever asked is told once. A person never gets the same thing twice.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { DAY, alice, bob, newTask } from "../fixtures/seed.ts";

const svc = { id: "svc_host", kind: "service" as const };
const HOUR = 3_600_000;

/** Alice was last in Vyre at `here.at`. */
function setup(): { h: Harness; here: { at: number; broken?: boolean } } {
  const h = harness();
  const here: { at: number; broken?: boolean } = { at: h.now() - HOUR };
  h.callee("devices.presence", () => {
    if (here.broken) throw new Error("no");
    return { people: [{ personId: alice.id, state: "offline", lastSeenAt: here.at }] };
  });
  return { h, here };
}
const give = async (h: Harness, title: string, from = bob.id): Promise<string> =>
  (await h.call("tasks.create", newTask({ title, assigned: alice }), { id: from })).task.id as string;
/** One beat of the clock; who was told what. */
const beat = async (h: Harness): Promise<string[]> => {
  await h.call("tasks.clock", {}, svc);
  return h.events.filter((e) => e.name === "task.nudged").map((e) => `${e.payload["why"]}:${e.payload["notify"]}:${e.payload["title"]}`);
};

test("a day unseen: reminded once; another day: whoever asked is told once; then nothing", async () => {
  const { h } = setup();
  await give(h, "Send the quote");
  h.advance(23 * HOUR);
  assert.deepEqual(await beat(h), [], "not a day yet");
  h.advance(2 * HOUR);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:Send the quote`]);
  assert.deepEqual(await beat(h), [], "once");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`still_unseen:${bob.id}:Send the quote`]);
  h.advance(5 * DAY);
  assert.deepEqual(await beat(h), [], "never the same thing twice");
});

test("somebody who has been in Vyre since is left alone, before and after the reminder", async () => {
  const { h, here } = setup();
  await give(h, "Send the quote");
  here.at = h.now() + HOUR;
  h.advance(2 * DAY);
  assert.deepEqual(await beat(h), []);
  const second = setup();
  await give(second.h, "Call the client");
  second.h.advance(DAY);
  assert.equal((await beat(second.h)).length, 1);
  second.here.at = second.h.now() + HOUR;
  second.h.advance(DAY);
  assert.deepEqual(await beat(second.h), [], "they came: whoever asked hears nothing");
});

test("a task somebody made for themselves is never chased", async () => {
  const { h } = setup();
  await give(h, "My own", alice.id);
  h.advance(3 * DAY);
  assert.deepEqual(await beat(h), []);
});

test("several tasks for the same person are one message", async () => {
  const { h } = setup();
  await give(h, "First");
  h.advance(HOUR);
  await give(h, "Second");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:First`]);
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`still_unseen:${bob.id}:First`]);
});

test("when it cannot be told whether they were here, nothing is said, and it is asked again", async () => {
  const { h, here } = setup();
  await give(h, "Send the quote");
  h.advance(2 * DAY);
  here.broken = true;
  assert.deepEqual(await beat(h), []);
  delete here.broken;
  assert.equal((await beat(h)).length, 1);
});

test("tasks given hours apart are still one open reminder, until the person has been in again", async () => {
  const { h, here } = setup();
  await give(h, "First");
  h.advance(3 * HOUR);
  await give(h, "Second");
  h.advance(22 * HOUR);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:First`]);
  h.advance(3 * HOUR);
  assert.deepEqual(await beat(h), [], "Second is a day old now: no second reminder");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`still_unseen:${bob.id}:First`], "whoever asked is told once");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [], "and not again for the second task");
  here.at = h.now();
  h.advance(HOUR);
  await give(h, "Third");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:Third`], "they came and left again: a new reminder is owed");
});

test("a task that keeps being written to is still chased: the day counts from when the person got it", async () => {
  const { h } = setup();
  const id = await give(h, "Busy");
  h.advance(20 * HOUR);
  await h.call("tasks.update", { taskId: id, title: "Busy, with a note" }, { id: bob.id });
  h.advance(5 * HOUR);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:Busy, with a note`]);
});

test("a task taken away and given back starts over: reminded again, and only a day later is the asker told", async () => {
  const { h } = setup();
  const id = await give(h, "Sign the lease");
  h.advance(DAY);
  assert.equal((await beat(h)).length, 1);
  await h.call("tasks.assign", { taskId: id, slot: "assigned", to: { kind: "person", id: bob.id } }, { id: bob.id });
  h.advance(HOUR);
  await h.call("tasks.assign", { taskId: id, slot: "assigned", to: alice }, { id: bob.id });
  h.advance(2 * HOUR);
  assert.deepEqual(await beat(h), [], "they have only just got it back");
  h.advance(DAY);
  assert.deepEqual(await beat(h), [`unseen:${alice.id}:Sign the lease`]);
});

const beats = async (h: Harness, days: number): Promise<string[]> => {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    h.advance(DAY);
    out.push(...(await beat(h)));
  }
  return out;
};

test("an old reminder counts only while its task is open: a later task is chased again", async () => {
  const { h } = setup();
  const id = await give(h, "First");
  await beats(h, 2);
  await h.call("tasks.transition", { taskId: id, to: "canceled" }, { id: bob.id });
  h.advance(14 * DAY);
  await give(h, "Second");
  assert.deepEqual(await beats(h, 2), [`unseen:${alice.id}:Second`, `still_unseen:${bob.id}:Second`]);
});

for (const kind of ["answer", "unblock", "review", "approve", "signature"])
  test(`a waiting ${kind} request is chased like a task`, async () => {
    const { h } = setup();
    await h.call("tasks.create", newTask({ kind, title: "Which price?", assigned: alice }), { id: bob.id });
    assert.deepEqual(await beats(h, 4), [`unseen:${alice.id}:Which price?`, `still_unseen:${bob.id}:Which price?`]);
  });

test("an approval the safety gate holds has its own reminder and is left alone", async () => {
  const { h } = setup();
  await h.call("tasks.create", newTask({ kind: "approve", title: "Send it?", assigned: alice, source: { kind: "gate", id: "hld_1" } }), svc);
  assert.deepEqual(await beats(h, 4), []);
});

test("a help request on a task gets one reminder, not one from each clock rule", async () => {
  const { h } = setup();
  const parent = await give(h, "The work", alice.id);
  await h.call("tasks.create", newTask({ kind: "unblock", title: "Need the file", assigned: alice, parentTaskId: parent }), { id: bob.id });
  const all = await beats(h, 4);
  assert.equal(all.filter((x) => x.includes(`:${alice.id}:`)).length, 1, all.join(" | "));
});

const carol = { kind: "person" as const, id: "usr_carol" };

test("an old reminder about a task that was put away does not silence the next one", async () => {
  const { h } = setup();
  const id = await give(h, "First");
  await beats(h, 2);
  await h.call("tasks.archive", { taskId: id }, { id: bob.id });
  h.advance(14 * DAY);
  await give(h, "Second");
  assert.deepEqual(await beats(h, 2), [`unseen:${alice.id}:Second`, `still_unseen:${bob.id}:Second`]);
});

test("work waiting for a person to check it: the reviewer is reminded once, then whoever asked is told", async () => {
  const { h } = setup();
  const id = (await h.call("tasks.create", newTask({ title: "Check me", assigned: bob, reviewer: alice }), { id: carol.id })).task.id as string;
  await h.call("tasks.transition", { taskId: id, to: "doing" }, { id: bob.id });
  h.advance(3 * DAY);
  await h.call("tasks.submit", { taskId: id, summary: "done" }, { id: bob.id });
  const all = await beats(h, 10);
  assert.equal(all.filter((x) => x.includes(`:${alice.id}:`)).length, 1, all.join(" | "));
  assert.deepEqual(all.filter((x) => x.includes(`:${carol.id}:`)), [`still_unseen:${carol.id}:Check me`], all.join(" | "));
});

for (const gap of [0, HOUR])
  test(`two help requests on one task, ${gap ? "an hour apart" : "at once"}: each person is reminded once`, async () => {
    const { h } = setup();
    const parent = await give(h, "The work", bob.id);
    await h.call("tasks.create", newTask({ kind: "unblock", title: "Ask Carol", assigned: carol, parentTaskId: parent }), { id: bob.id });
    h.advance(gap);
    await h.call("tasks.create", newTask({ kind: "unblock", title: "Ask Alice", assigned: alice, parentTaskId: parent }), { id: bob.id });
    const all = await beats(h, 8);
    for (const who of [alice.id, carol.id])
      assert.equal(all.filter((x) => x.includes(`:${who}:`)).length, 1, `${who}: ${all.join(" | ")}`);
  });
