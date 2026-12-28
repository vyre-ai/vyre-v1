// An answer belongs to the one wake-up it was started for, both when it reports and when it ends (forum #242nskyy). The engine names the goal wake-up an agent had last begun (goalWake); the goal never guesses
// from the clock or from which wake-up happens to be open.
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, host, labGoal, step, world } from "../fixtures/world.ts";

const lead = { id: LEAD, kind: "agent", actingFor: "usr_owner" };
type Woken = { payload: { wakeId?: unknown; attempt?: unknown; reason?: unknown } };
const nameOf = (e: Woken): string => `${String(e.payload.wakeId)}:${String(e.payload.attempt)}`;

async function scene() {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const claim = (e: Woken) =>
    w.call("goals.wake_claim", { goalId: goal.id, wakeId: e.payload.wakeId, attempt: e.payload.attempt }, host);
  const report = (o: object = {}, who: object = lead) =>
    w.call("goals.report", { goalId: goal.id, summary: "s", done: [], next: "n", ...o }, who as never);
  const state = (id: unknown): unknown =>
    (w.db.all("SELECT state FROM goals_wake WHERE id = ?", String(id))[0] as { state?: string } | undefined)?.state;
  const first = w.woken()[0]!;
  await claim(first);
  return { w, goal, claim, report, state, first };
}

test("the news that an older answer ended, arriving late, does not put the next check-in back", async () => {
  const s = await scene();
  await s.report({ wakeId: s.first.payload["wakeId"] });
  s.w.tick(26 * 3_600_000);
  await s.w.sweep();
  const next = s.w.woken().at(-1)!;
  assert.notEqual(next.payload["wakeId"], s.first.payload["wakeId"]);
  await s.claim(next);
  const end = (turnId: string, goalWake?: string) =>
    s.w.turn("turn.completed", { turnId, threadId: s.goal.threadId, agentId: LEAD, costMicros: 0, goalWake });
  await end("trn_first", nameOf(s.first));
  assert.equal(s.state(next.payload["wakeId"]), "claimed", "the end of the first answer is not the end of the second");
  await end("trn_message");
  assert.equal(s.state(next.payload["wakeId"]), "claimed", "nor is the end of an answer to a message");
  assert.match((await s.w.call("goals.brief", { goalId: s.goal.id })).text as string, /You were woken because/);
  await end("trn_next", nameOf(next));
  assert.equal(s.state(next.payload["wakeId"]), "pending", "its own end without a check-in asks again");
});

test("an older try that ends late does not count for the newer try of the same check-in", async () => {
  const s = await scene();
  const id = String(s.first.payload["wakeId"]);
  await s.w.turn("turn.failed", { turnId: "trn_1", threadId: s.goal.threadId, agentId: LEAD, code: "provider.unavailable", goalWake: `${id}:1` });
  s.w.tick(2 * 60_000);
  await s.w.sweep();
  const again = s.w.woken().at(-1)!;
  assert.equal(nameOf(again), `${id}:2`);
  await s.claim(again);
  await s.w.turn("turn.failed", { turnId: "trn_1b", threadId: s.goal.threadId, agentId: LEAD, code: "provider.unavailable", goalWake: `${id}:1` });
  assert.equal(s.state(id), "claimed");
});

test("a report written before the agent has begun the next wake-up leaves that one to be asked", async () => {
  const s = await scene();
  const id = s.first.payload["wakeId"];
  // the agent answers a person's message in the goal chat; the wake-up waits in line behind it
  s.w.state.turn = { kind: "message", routine: false, goalWake: "" };
  const inChat = { ...lead, thread: s.goal.threadId };
  await s.report({}, inChat);
  assert.equal(s.state(id), "claimed", "it was woken for something this answer does not know of");
  assert.equal(s.w.named("goal.reported").at(-1)!.payload["wakeId"], undefined, "and nobody is told it was answered");
  // now its own answer
  s.w.state.turn = { kind: "wake", routine: false, goalWake: nameOf(s.first) };
  await s.report({}, inChat);
  assert.equal(s.state(id), "reported");
  assert.equal(s.w.named("goal.reported").at(-1)!.payload["wakeId"], id);
});

test("an agent that names the wake-up in its report has answered it, begun or not", async () => {
  const s = await scene();
  s.w.state.turn = { kind: "message", routine: false, goalWake: "" };
  await s.report({ wakeId: s.first.payload["wakeId"] }, { ...lead, thread: s.goal.threadId });
  assert.equal(s.state(s.first.payload["wakeId"]), "reported");
});

test("a report that names another wake-up does not tick off the one that is out", async () => {
  const s = await scene();
  await s.report({ wakeId: s.first.payload["wakeId"] });
  s.w.tick(26 * 3_600_000);
  await s.w.sweep();
  const next = s.w.woken().at(-1)!;
  await s.claim(next);
  s.w.state.turn = { kind: "wake", routine: false, goalWake: nameOf(s.first) };
  await s.report({ wakeId: s.first.payload["wakeId"] }, { ...lead, thread: s.goal.threadId });
  assert.equal(s.state(next.payload["wakeId"]), "claimed");
});

test("a check-in that falls due while the agent answers another wake-up is asked on its own afterwards", async () => {
  const s = await scene();
  assert.doesNotMatch(String(s.first.payload["reason"]), /checkin/);
  s.w.tick(26 * 3_600_000);
  // the wake-up went out just now, so it is still being answered
  s.w.db.run("UPDATE goals_wake SET sent_at = ? WHERE id = ?", s.w.state.now, String(s.first.payload["wakeId"]));
  await s.w.sweep();
  s.w.state.turn = { kind: "wake", routine: false, goalWake: nameOf(s.first) };
  await s.report({ wakeId: s.first.payload["wakeId"] }, { ...lead, thread: s.goal.threadId });
  const last = s.w.woken().at(-1)!;
  assert.notEqual(last.payload["wakeId"], s.first.payload["wakeId"]);
  assert.match(String(last.payload["reason"]), /checkin/);
});

test("a goal paused and resumed while its agent is busy asks again at once, not after 45 minutes", async () => {
  const s = await scene();
  const [wakeId, attempt] = [s.first.payload["wakeId"], s.first.payload["attempt"]];
  const back = () => s.w.call("goals.wake_claim", { goalId: s.goal.id, wakeId, attempt, back: true }, host);
  const sent = s.w.woken().length;
  // the engine hears of the pause only after the goal went on
  await s.w.call("goals.pause", { goalId: s.goal.id });
  await s.w.call("goals.resume", { goalId: s.goal.id });
  assert.equal(s.w.woken().length, sent);
  await back();
  assert.equal(s.w.woken().length, sent + 1);
  await back();
  assert.equal(s.w.woken().length, sent + 1, "told twice, asked once");
});

test("a wake-up given back while the goal is paused waits for the resume, with its reason", async () => {
  const s = await scene();
  const sent = s.w.woken().length;
  await s.w.call("goals.pause", { goalId: s.goal.id });
  await s.w.call("goals.wake_claim", { goalId: s.goal.id, wakeId: s.first.payload["wakeId"], attempt: 1, back: true }, host);
  assert.equal(s.w.woken().length, sent);
  await s.w.call("goals.resume", { goalId: s.goal.id });
  assert.equal(s.w.woken().length, sent + 1);
  assert.match(String(s.w.woken().at(-1)!.payload["reason"]), /start/);
});

test("only a try that is out can be given back", async () => {
  const s = await scene();
  const id = s.first.payload["wakeId"];
  await s.w.call("goals.wake_claim", { goalId: s.goal.id, wakeId: id, attempt: 7, back: true }, host);
  assert.equal(s.state(id), "claimed");
  await s.report({ wakeId: id });
  await s.w.call("goals.wake_claim", { goalId: s.goal.id, wakeId: id, attempt: 1, back: true }, host);
  assert.equal(s.state(id), "reported");
  await assert.rejects(s.w.call("goals.wake_claim", { goalId: s.goal.id, wakeId: id, attempt: 1, back: true }));
});
