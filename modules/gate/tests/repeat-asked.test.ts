// An agent that posts a second check-in on the same goal before the first was answered: the request that waits takes the new words, and nobody finds a pile of old ones.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bob, bot, bot2, parkInput } from "../fixtures/seed.ts";
import { findHold, holdsWhere } from "../projections.ts";

type Parked = { holdId: string; taskId: string };
type Redraw = { taskId: string; payloadHash: string; blocks: { data: { note?: string; input?: unknown } }[] };
const THREAD = "thr_1";

function world(o: Parameters<typeof harness>[0] = {}) {
  const h = harness(o);
  h.callee("settings.public_of", () => ({ timezone: "Asia/Bangkok" }));
  h.callee("access.principals.get", () => ({ principal: { owner: alice.id, name: "Dex" } }));
  h.callee("tasks.held_revise", () => ({ ok: true }));
  h.callee("tasks.get", () => ({ task: {} }));
  let nth = 0;
  const ask = (summary: string, over: Record<string, unknown> = {}, input: Record<string, unknown> = {}): Promise<Parked> => {
    nth += 1;
    const words = { goalId: "gol_1", summary, ...input };
    return h.call("gate.park", parkInput({ capName: "goals.report", act: "approve", input: words, payloadHash: `ph:${JSON.stringify(words)}`, decisionId: `dec_${nth}`, threadId: THREAD, ...over }), as((over["principal"] as typeof bot | undefined) ?? bot)) as Promise<Parked>;
  };
  return { h, ask };
}
const waiting = (h: Harness) => holdsWhere(h.db, "state = 'held'");
const wordsOf = (h: Harness, id: string): unknown => (findHold(h.db, id)!.input as { summary: string }).summary;
const redraws = (h: Harness): Redraw[] => h.callsTo("tasks.held_revise").map((c) => c.input as Redraw);

test("a second check-in on the same goal changes the request that waits", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  const was = findHold(h.db, first.holdId)!;
  h.advance(60_000);
  const second = await ask("Words two");
  assert.deepEqual([second.holdId, second.taskId], [first.holdId, first.taskId]);
  assert.equal(waiting(h).length, 1);
  assert.equal(h.callsTo("tasks.create").length, 1, "one card");
  const now = findHold(h.db, first.holdId)!;
  assert.equal(wordsOf(h, first.holdId), "Words two");
  assert.notEqual(now.payloadHash, was.payloadHash);
  assert.deepEqual([now.decisionId, now.expiresAt, now.createdAt], [was.decisionId, was.expiresAt, was.createdAt]);
  const [card] = redraws(h);
  assert.equal(card!.taskId, first.taskId);
  assert.equal(card!.payloadHash, now.payloadHash, "the card and the request hold the same words");
  assert.match(JSON.stringify(card!.blocks), /Words two/);
  assert.doesNotMatch(JSON.stringify(card!.blocks), /Words one/);
  assert.match(card!.blocks[0]!.data.note!, /changed .*Thu 9 Oct, 15:54/, "the card says that it changed, and when, by the clock of the person asked");
  const told = h.events.map((e) => [e.name, e.payload["was"], e.payload["now"], e.payload["by"]]);
  assert.deepEqual(told, [["gate.revised", "Words one", "Words two", bot.id]]);
});

test("the same words again change nothing", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  const second = await ask("Words one");
  assert.equal(second.holdId, first.holdId);
  assert.equal(redraws(h).length, 0);
  assert.deepEqual(h.events, []);
});

test("anything else that differs is a request of its own", async () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown>?][] = [
    ["another goal", {}, { goalId: "gol_2" }],
    ["another agent", { principal: bot2 }],
    ["another person", { actingFor: bob.id }],
    ["another chat", { threadId: "thr_2" }],
    ["another run", { runId: "run_2" }],
    ["another action", { capName: "goals.update" }],
    ["another rule", { act: "send" }],
  ];
  for (const [what, over, input] of cases) {
    const { h, ask } = world();
    const first = await ask("Words one");
    const second = await ask("Words two", over, input);
    assert.notEqual(second.holdId, first.holdId, what);
    assert.equal(wordsOf(h, first.holdId), "Words one", what);
    assert.equal(redraws(h).length, 0, what);
  }
});

test("a request that is answered or on its way is never changed", async () => {
  for (const set of ["state = 'approved'", "state = 'denied'", "sending_at = 5"]) {
    const { h, ask } = world();
    const first = await ask("Words one");
    h.db.run(`UPDATE gate_holds SET ${set} WHERE id = ?`, first.holdId);
    const second = await ask("Words two");
    assert.notEqual(second.holdId, first.holdId, set);
    assert.equal(wordsOf(h, first.holdId), "Words one", set);
  }
});

test("a request handed to somebody else stays theirs, and the new words ask again", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  h.db.run("UPDATE gate_holds SET approver = ? WHERE id = ?", JSON.stringify(bob), first.holdId);
  assert.notEqual((await ask("Words two")).holdId, first.holdId);
  assert.equal(wordsOf(h, first.holdId), "Words one");
});

test("new words from something closed: only the person may answer, and the card warns", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  const second = await ask("Words two", { closedWords: true });
  assert.equal(second.holdId, first.holdId);
  assert.match(redraws(h)[0]!.blocks[0]!.data.note!, /read something private/);
  const rule = findHold(h.db, first.holdId)!.rule as { personOnly?: boolean; closedWords?: boolean };
  assert.deepEqual([rule.personOnly, rule.closedWords], [true, true]);
  assert.ok(h.callsTo("tasks.working_notes.set").some((c) => c.input.taskId === first.taskId && c.input.key === "gate.person_only"));
});

test("the same words, now with something closed read before them, warn too", async () => {
  const { h, ask } = world();
  await ask("Words one");
  await ask("Words one", { closedWords: true });
  assert.equal(waiting(h).length, 1);
  assert.match(redraws(h)[0]!.blocks[0]!.data.note!, /read something private/);
});

test("a request with a warning never loses it to words without one", async () => {
  const { h, ask } = world();
  const first = await ask("Words one", { closedWords: true });
  const second = await ask("Words two");
  assert.notEqual(second.holdId, first.holdId);
  assert.equal(wordsOf(h, first.holdId), "Words one");
});

test("the same agent for two people, both answered by the same person: two requests", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  h.db.run("UPDATE gate_holds SET acting_for = ? WHERE id = ?", bob.id, first.holdId);
  assert.notEqual((await ask("Words two")).holdId, first.holdId);
  assert.equal(wordsOf(h, first.holdId), "Words one");
});

test("two repeats that cross: the card ends with the words that a yes sends", async () => {
  for (const refused of [false, true]) {
    const { h, ask } = world();
    const first = await ask("Words one");
    let free = (): void => undefined;
    const slow = new Promise<void>((r) => (free = r));
    let reached = (): void => undefined;
    const drawing = new Promise<void>((r) => (reached = r));
    const cards = new Map<string, string>(); // what the card of each request was last drawn with
    const held = findHold(h.db, first.holdId)!.payloadHash;
    let nth = 0;
    h.callee("tasks.held_revise", async (i: Redraw) => {
      nth += 1;
      if (nth === 1) {
        reached();
        await slow;
        if (refused) throw new Error("the task refused");
      }
      cards.set(i.taskId, i.payloadHash);
      return { ok: true };
    });
    const two = ask("Words two");
    await drawing;
    const three = ask("Words three");
    for (let i = 0; i < 200; i += 1) await new Promise((r) => setImmediate(r)); // the third gets as far as it can while the second is still being drawn
    free();
    await Promise.all([two, three]);
    const now = findHold(h.db, first.holdId)!;
    const last = findHold(h.db, (await three).holdId)!;
    // a refused redraw sends the second on to a card of its own, and the third may join either one
    assert.equal(cards.get(now.taskId) ?? held, now.payloadHash, `the card and the request hold the same words${refused ? ", also after a refusal" : ""}`);
    assert.equal(cards.get(last.taskId) ?? last.payloadHash, last.payloadHash);
    assert.equal(wordsOf(h, (await three).holdId), "Words three");
  }
});

test("a card that can not be drawn again keeps its words, and the new ones ask on their own", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  const was = findHold(h.db, first.holdId)!;
  h.callee("tasks.held_revise", () => {
    throw new Error("the task refused");
  });
  const second = await ask("Words two", { closedWords: true });
  assert.notEqual(second.holdId, first.holdId);
  const now = findHold(h.db, first.holdId)!;
  assert.deepEqual([now.input, now.inputHash, now.payloadHash, now.rule, now.stands], [was.input, was.inputHash, was.payloadHash, was.rule, was.stands]);
  assert.equal(wordsOf(h, second.holdId), "Words two");
});

test("a yes that lands while the card is drawn again: it never posts the new words unread", async () => {
  const { h, ask } = world();
  const first = await ask("Words one");
  const old = findHold(h.db, first.holdId)!;
  const posted: string[] = [];
  h.callee("goals.report", (i: { summary: string }) => (posted.push(i.summary), { posted: true }));
  const approvalToken = h.sealToken({ task: first.taskId, hold: first.holdId, decision: old.decisionId, hash: old.payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  let answer = "";
  h.callee("tasks.held_revise", async () => {
    answer = await h.call("gate.release", { holdId: first.holdId, taskId: first.taskId, approvalToken }, as(alice, { device: "dev_1" })).then(() => "accepted", () => "refused");
    return { ok: true };
  });
  await ask("Words two");
  assert.equal(answer, "refused");
  assert.deepEqual(posted, []);
  assert.equal(wordsOf(h, first.holdId), "Words two");
});
