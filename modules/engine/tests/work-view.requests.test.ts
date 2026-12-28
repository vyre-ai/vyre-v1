// Which request stands for an agent beside a chat: a good answer to one never hides that another failed or was stopped, and a real new try takes its place.
import test from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../fixtures/harness.ts";
import { A, B, kinds, question, world } from "../fixtures/work-world.ts";

/** A page is asked for and ends badly; something else, sent while it was made, goes well. */
const pageThen = (how: "failed" | "cancelled", second: { kind?: string; reason?: string } = {}) => {
  const w = world();
  const page = w.typed("Build the price page", NOW - 9000, [A], "consumed", second.reason ?? null);
  w.turn(A, NOW - 8900, NOW - 6000, how);
  w.typed("And what day is it?", NOW - 7000, [A], "consumed", null, second.kind);
  w.turn(A, NOW - 5900, NOW - 5000, "completed");
  w.post(A, "It is Monday.", NOW - 5000);
  return { w, page };
};

test("a request that failed or was stopped stays missing when the same agent answers another one, sent meanwhile", async () => {
  for (const [how, kind] of [["failed", "failed"], ["cancelled", "stopped"]] as const) {
    const v = await pageThen(how).w.view();
    assert.deepEqual([v.done, v.rows.map((r) => r.state), kinds(v)], [false, [kind], [kind]]);
  }
});

test("trying that request again, by anybody, takes the place of the failure", async () => {
  const { w, page } = pageThen("failed");
  w.row(A, NOW - 4000, { messageId: page, from: "usr_other" });
  w.turn(A, NOW - 3900, NOW - 3000, "completed", { asker: "usr_other" });
  assert.deepEqual([(await w.view()).done, (await w.view()).missing], [true, []]);
});

test("what a person writes to the agent after the failure takes its place; an agent that wakes by itself does not", async () => {
  for (const byHand of [true, false]) {
    const w = world();
    w.typed("Build the price page", NOW - 9000, [A]);
    w.turn(A, NOW - 8900, NOW - 6000, "failed");
    // somebody else still works, so it is one piece
    w.typed("Dex, check the text", NOW - 8000, [B]);
    w.turn(B, NOW - 7900, NOW - 2000, "completed");
    if (byHand) w.typed("Do it once more", NOW - 5000, [A]);
    else w.row(A, NOW - 5000, { about: "job:1" });
    w.turn(A, NOW - 4900, NOW - 3000, "completed");
    const v = await w.view();
    assert.deepEqual([v.rows.length, v.done, kinds(v)], [2, byHand, byHand ? [] : ["failed"]]);
  }
});

test("work that Send now cut on purpose is not stopped work; a Stop beside it still is", async () => {
  assert.equal((await pageThen("cancelled", { kind: "interrupt", reason: "interrupt" }).w.view()).done, true);
  assert.deepEqual(kinds(await pageThen("cancelled", { kind: "interrupt", reason: "stop" }).w.view()), ["stopped"]);
  assert.deepEqual(kinds(await pageThen("failed", { kind: "interrupt", reason: "interrupt" }).w.view()), ["failed"]);
});

test("a question in the last paragraph counts; one that is only quoted or in a link does not", async () => {
  for (const [body, asks] of [
    ["The page is there.\n\nWhich price should I use? I go on as soon as I know.", "Which price should I use?"],
    ["Why not blue? It is hard to read.\n\nThe page is ready.", undefined],
    ["The heading now says \"Which price?\" in both places.", undefined],
    ["The page is at https://example.com/?a=1 now.", undefined],
  ] as const) {
    const w = world();
    w.typed("Make the page", NOW - 9000, [A]);
    w.turn(A, NOW - 8900, NOW - 6000, "completed");
    w.post(A, body, NOW - 6000);
    const v = await w.view();
    assert.deepEqual([v.done, v.missing.map((m) => m.text)], [asks === undefined, asks === undefined ? [] : [asks]], body);
  }
});

test("a message written while the agent worked belongs to that work, also when a Stop came before it was in the queue", async () => {
  const w = world();
  w.typed("Build the price page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "cancelled");
  w.typed("And what day is it?", NOW - 6050, [A], "consumed", null, "message", 100);
  w.turn(A, NOW - 5900, NOW - 5000, "completed");
  w.post(A, "It is Monday.", NOW - 5000);
  assert.deepEqual(kinds(await w.view()), ["stopped"]);
});

test("the answer to an older question belongs to that question: it hides no failure of another request", async () => {
  const w = world();
  w.typed("Set the price", NOW - 9500, [A]);
  w.turn(A, NOW - 9400, NOW - 9100, "completed");
  w.post(A, "I need one thing.", NOW - 9100, [question("answered", { answeredAt: NOW - 5000 })]);
  w.typed("Build the price page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "failed");
  w.row(A, NOW - 5000, { about: "answer:tsk_q" });
  w.turn(A, NOW - 4900, NOW - 4000, "completed");
  w.post(A, "The price is set.", NOW - 4000);
  assert.deepEqual([(await w.view()).done, kinds(await w.view())], [false, ["failed"]]);
});

test("a card's answer is posted in the person's name: it is no new request, so it hides no failure; what they write themselves does", async () => {
  const w = world();
  w.typed("Set the price", NOW - 9500, [A]);
  w.turn(A, NOW - 9400, NOW - 9100, "completed");
  const card = question("done", { answeredAt: NOW - 5000 });
  w.post(A, "", NOW - 9100, [card]);
  w.typed("Build the price page", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, NOW - 6000, "failed");
  Object.assign(card.data, { answerMessageId: w.typed("Answered: 29 (a)", NOW - 4950, [A]) });
  w.turn(A, NOW - 4900, NOW - 4000, "completed");
  w.post(A, "The price is set.", NOW - 4000);
  assert.deepEqual([(await w.view()).done, kinds(await w.view())], [false, ["failed"]]);
  w.typed("Leave the page, thanks", NOW - 3000, [A]);
  w.turn(A, NOW - 2900, NOW - 2000, "completed");
  assert.equal((await w.view()).done, true);
});

test("a job typed on Home that moved to its own thread was not stopped, and is not done either: Home says nothing of it", async () => {
  const w = world();
  w.typed("Look up 24 customers", NOW - 9000, [A], "cancelled", "own_thread");
  w.turn(A, NOW - 8900, NOW - 6000, "cancelled");
  const v = await w.view();
  assert.deepEqual([v.done, v.missing, v.rows], [false, [], []]);
  assert.equal((await w.view(NOW - 7000)).rows[0]?.state, "working");
});

test("a job that moved hides nothing: a request that failed on Home is still said", async () => {
  const w = world();
  w.typed("Set the price", NOW - 9500, [A]);
  w.turn(A, NOW - 9400, NOW - 6000, "failed");
  w.typed("Look up 24 customers", NOW - 9000, [A], "cancelled", "own_thread");
  w.turn(A, NOW - 5900, NOW - 5000, "cancelled");
  assert.deepEqual(kinds(await w.view()), ["failed"]);
});
