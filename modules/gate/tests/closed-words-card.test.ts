// The card that asks a person to allow words not everyone can open shows every value whole: their yes is for all of it, so nothing may be cut off.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { findHold } from "../projections.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";

const LONG = `Repaint the room. ${"Two coats, the long wall first. ".repeat(30)}Then the door.`;

test("a card that warns about closed words shows a long value to its last word", async () => {
  const h = harness();
  await h.call("gate.park", parkInput({ decisionId: "d_words", capName: "tasks.create", input: { kind: "work", title: "Repaint", summary: LONG }, act: "authority", closedWords: true, principal: alice, actingFor: undefined, ask: { by: bot, what: "Make a task" } }), as(alice));
  // the table is what the person reads; the raw input the card also carries is not shown
  const card = h.callsTo("tasks.create")[0]!.input as { blocks: { type: string; data: { rows?: [string, string][] } }[] };
  assert.equal(card.blocks.find((b) => b.type === "table")?.data.rows?.find(([k]) => k === "summary")?.[1], LONG);
});

// guard, 27 Dec: a yes to these words is a yes from the person they came through, whatever rule the act has
test("a card about closed words may only be answered by the person who was asked", async () => {
  const h = harness();
  const owner = { kind: "person" as const, id: "usr_owner" };
  await h.call("gate.rules.set", { act: "send", scope: "space", mode: "hold", approvers: "role:admin" }, as(owner));
  const p = (await h.call("gate.park", parkInput({ decisionId: "d_theirs", closedWords: true }), as(bot))) as { holdId: string };
  const hold = findHold(h.db, p.holdId)!;
  assert.deepEqual(hold.approver, { kind: "person", id: alice.id });
  assert.equal(hold.rule.approvers, "asker");
});

type Card = { blocks: { type: string; data: { pairs?: [string, string][] } }[] };
const who = (h: ReturnType<typeof harness>): string | undefined =>
  (h.callsTo("tasks.create")[0]!.input as Card).blocks.find((b) => b.type === "pairs")?.data.pairs?.find(([k]) => k === "Who can read it")?.[1];
const park = async (h: ReturnType<typeof harness>, capName: string, input: unknown): Promise<void> => {
  await h.call("gate.park", parkInput({ decisionId: "d_read", capName, input, act: "authority", closedWords: true, principal: alice, actingFor: undefined, ask: { by: bot, what: "Make a task" } }), as(alice));
};

// guard, 27 Dec: a task filed in a place is also read by everyone who can open that place, and the card says so
test("a new task with no chat that is filed in a place says who can open the place", async () => {
  const h = harness();
  await park(h, "tasks.create", { kind: "work", title: "Repaint", recordId: "rec_1" });
  assert.match(who(h) ?? "", /everyone who can open the place it is filed in/);
});

test("a change to a task says who can read the task that is there now", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "agent", id: bot.id }, source: { kind: "api", id: "x" } } }));
  await park(h, "tasks.update", { taskId: "tsk_1", summary: LONG });
  assert.equal(who(h), "everyone in the Space");
});

test("a change to a chat's task is read by the person and those named on it", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "person", id: alice.id }, source: { kind: "chat", id: "thr_1" } } }));
  await park(h, "tasks.update", { taskId: "tsk_1", summary: LONG });
  assert.doesNotMatch(who(h) ?? "everyone", /everyone/);
  assert.match(who(h) ?? "", /^You, /);
});

// guard, 27 Dec: a chat's task that also sits in a project or on a record is read by everyone who can open that place
test("a chat's task that is filed in a place says who can open the place", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "person", id: alice.id }, source: { kind: "chat", id: "thr_1" }, recordId: "rec_1" } }));
  await park(h, "tasks.update", { taskId: "tsk_1", summary: LONG });
  assert.match(who(h) ?? "", /everyone who can open the place it is filed in/);
});

test("linking a task to a record says who reads it now and that the record opens it", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "person", id: alice.id }, source: { kind: "chat", id: "thr_1" } } }));
  await park(h, "tasks.links.add", { taskId: "tsk_1", recordId: "rec_2" });
  assert.match(who(h) ?? "", /^You, .*everyone who can open the record it is linked to/);
});

test("when who a task is shared with can not be looked up, the card says there may be others", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "person", id: alice.id }, source: { kind: "chat", id: "thr_1" } } }));
  h.callee("access.shares_of", () => {
    throw new Error("not to be had");
  });
  await park(h, "tasks.update", { taskId: "tsk_1", summary: LONG });
  assert.match(who(h) ?? "", /others who can already see this task/);
});

test("giving a task or writing a note on it says who reads it, and names who gets it", async () => {
  const chatTask = () => ({ task: { assigned: { kind: "agent", id: bot.id }, source: { kind: "chat", id: "thr_1" } } });
  for (const [cap, input] of [["tasks.delegate", { taskId: "tsk_1", to: { kind: "person", id: alice.id }, note: LONG }], ["tasks.assign", { taskId: "tsk_1", slot: "reviewer", to: { kind: "person", id: alice.id } }]] as const) {
    const h = harness();
    h.callee("tasks.get", chatTask);
    h.callee("access.principals.get", () => ({ principal: { name: "Noah" } }));
    await park(h, cap, input);
    assert.match(who(h) ?? "", /^You, .*Noah/, cap);
    const table = (h.callsTo("tasks.create")[0]!.input as { blocks: { type: string; data: { rows?: [string, string][] } }[] }).blocks.find((b) => b.type === "table")!.data.rows!;
    assert.equal(table.find(([k]) => k === "to id")?.[1], "Noah", cap);
  }
  const h = harness();
  h.callee("tasks.get", chatTask);
  await park(h, "tasks.working_notes.set", { taskId: "tsk_1", key: "state", value: LONG });
  assert.match(who(h) ?? "", /^You, /);
});

// guard, 27 Dec: the task is shared while the card waits, so more people would read the words than the yes was for
test("a yes is not carried out when more people can read the task than its card named", async () => {
  const h = harness();
  let shared = false;
  h.callee("tasks.get", () => ({ task: { assigned: { kind: "agent", id: bot.id }, source: { kind: "chat", id: "thr_1" } } }));
  h.callee("access.shares_of", () => ({ shares: shared ? [{ grant: { subject: { kind: "person", id: "usr_noah" }, resource: { id: "tsk_1" } } }] : [] }));
  h.callee("access.principals.get", (i: { principal: { id: string } }) => ({ principal: { name: i.principal.id === "usr_noah" ? "Noah" : "Scout" } }));
  const p = (await h.call("gate.park", parkInput({ decisionId: "d_late", capName: "tasks.update", input: { taskId: "tsk_1", summary: LONG }, act: "authority", closedWords: true, principal: alice, actingFor: undefined, ask: { by: bot, what: "Change a task" } }), as(alice))) as { holdId: string; taskId: string };
  const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: "d_late", hash: findHold(h.db, p.holdId)!.payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  shared = true;
  await assert.rejects(h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, { id: alice.id, kind: "person", device: "dev_1" }), (e) => reasonOf(e) === "readers_changed");
  assert.equal(findHold(h.db, p.holdId)!.state, "held");
});

// guard, 27 Dec: Vyre's own agent asks from a chat for a new task, and somebody joins the chat while the card waits
test("a new task from a chat is not made when the chat got another reader after the card was made", async () => {
  const h = harness({ readAs: true });
  const members = [alice.id as string];
  h.callee("threads.get", (_i, who) => {
    if (!members.includes(who?.id ?? alice.id)) throw new Error("not theirs");
    return { thread: { kind: "chat" } };
  });
  h.callee("access.principals.list", () => ({ principals: [{ id: alice.id }, { id: "usr_noah" }] }));
  h.callee("access.shares_of", () => ({ shares: [] }));
  h.callee("access.principals.get", (i: { principal: { id: string } }) => ({ principal: { name: i.principal.id === "usr_noah" ? "Noah" : "Scout" } }));
  const p = (await h.call("gate.park", parkInput({ decisionId: "d_new", capName: "tasks.create", input: { kind: "work", title: "Repaint", summary: LONG }, act: "authority", closedWords: true, principal: alice, actingFor: undefined, threadId: "thr_1", ask: { by: bot, what: "Make a task" } }), as(alice))) as { holdId: string; taskId: string };
  const approvalToken = h.sealToken({ task: p.taskId, hold: p.holdId, decision: "d_new", hash: findHold(h.db, p.holdId)!.payloadHash, by: alice.id, forPerson: null, device: "dev_1", exp: h.now() + 600_000 });
  members.push("usr_noah");
  await assert.rejects(h.call("gate.release", { holdId: p.holdId, taskId: p.taskId, approvalToken }, { id: alice.id, kind: "person", device: "dev_1" }), (e) => reasonOf(e) === "readers_changed");
  assert.equal(findHold(h.db, p.holdId)!.state, "held");
});
