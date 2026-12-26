// Orphans close as a class (lane r42-alive): an ask whose source is gone is put away with one sentence, never deleted, and a second delivery of the same event changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, owner, newTask } from "../fixtures/seed.ts";
import { allTasks, saveTask } from "../projections.ts";
import { ensureThread } from "../handlers/thread.ts";
import { hostCalls } from "../impl.ts";
import { onChatGone, onGoalEnded, onParentFinished } from "../handlers/orphans.ts";

const me = { id: owner.id };
const svc = { id: "svc_host", kind: "service" as const };
const mk = async (
  h: Harness,
  over: Record<string, unknown> = {},
  who: Parameters<Harness["call"]>[2] = me,
): Promise<string> => (await h.call("tasks.create", newTask(over), who)).task.id as string;
const get = async (
  h: Harness,
  id: string,
): Promise<any> => // eslint-disable-line @typescript-eslint/no-explicit-any
  (await h.call("tasks.get", { taskId: id }, me)).task;
const chat = (h: Harness, name: string, threadId: string): Promise<string[]> =>
  Promise.resolve(onChatGone(h.ctxFor("tasks.archive", svc), { name, payload: { threadId } }));

test("a chat that was closed or erased puts away the questions and plans it asked; work from that chat stays", async () => {
  const h = harness();
  const q = await mk(h, { kind: "answer", title: "Which date?", source: { kind: "chat", id: "thr_1" } });
  const plan = await mk(h, { kind: "approve", title: "Approve the plan", source: { kind: "chat", id: "thr_1" } });
  const work = await mk(h, { title: "Write the letter", source: { kind: "chat", id: "thr_1" } });
  const other = await mk(h, { kind: "answer", title: "Another chat", source: { kind: "chat", id: "thr_2" } });
  assert.deepEqual((await chat(h, "thread.closed", "thr_1")).sort(), [q, plan].sort());
  const a = await get(h, q);
  assert.equal(a.archived.code, "gone");
  assert.equal(a.archived.why, "The chat it was asked in was closed.");
  assert.equal(a.state, "todo", "it keeps its state");
  assert.equal((await get(h, work)).archived, undefined);
  assert.equal((await get(h, other)).archived, undefined);
  assert.deepEqual(await chat(h, "thread.erased", "thr_1"), [], "a second delivery, or a later event, changes nothing");
  assert.equal((await get(h, q)).archived.why, "The chat it was asked in was closed.", "the first reason stands");
  // it is reversible
  await h.call("tasks.unarchive", { taskId: q }, me);
  assert.equal((await get(h, q)).archived, undefined);
});

test("a finished parent puts away its Unblock, and an Unblock of a parent still open stays", async () => {
  const h = harness();
  const parent = await mk(h, { assigned: alice });
  const live = await mk(h, { assigned: alice });
  const un = await mk(h, { kind: "unblock", title: "Key needed", parentTaskId: parent });
  const stay = await mk(h, { kind: "unblock", title: "Access needed", parentTaskId: live });
  await h.call("tasks.transition", { taskId: parent, to: "canceled" }, { id: alice.id });
  const ev = h.allEvents.filter((e) => e.name === "task.transitioned" && (e.payload as any).taskId === parent); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ran: string[][] = [];
  for (let i = 0; i < 2; i++)
    for (const e of ev) ran.push(onParentFinished(h.ctxFor("tasks.archive", svc), e as never));
  assert.deepEqual(ran, [[un], []], "put away once");
  assert.equal((await get(h, un)).archived.why, "The task it was blocking is finished.");
  assert.equal((await get(h, stay)).archived, undefined);
});

test("a held act is never put away by its chat closing: the Gate decides that", async () => {
  const h = harness();
  // a held act is made the way the Gate makes it: by the server
  const held = await mk(
    h,
    { kind: "approve", title: "Send the email", source: { kind: "gate", id: "act_1" }, assigned: owner },
    { id: "svc_host", kind: "service" },
  );
  const asked = await mk(h, { kind: "approve", title: "A plan", source: { kind: "chat", id: "thr_9" } });
  assert.deepEqual(await chat(h, "thread.closed", "thr_9"), [asked]);
  assert.equal((await get(h, held)).archived, undefined);
});

test("a goal that ended puts away the questions and holds it left open, not its work, and not another goal's", async () => {
  const h = harness();
  const ask = await mk(h, { kind: "answer", title: "Which budget?", source: { kind: "goal", id: "gol_1" } });
  const work = await mk(h, { title: "Write the report", source: { kind: "goal", id: "gol_1" } });
  const other = await mk(h, { kind: "answer", title: "Another goal", source: { kind: "goal", id: "gol_2" } });
  const ended = (): string[] =>
    onGoalEnded(h.ctxFor("tasks.archive", svc), {
      name: "goal.ended",
      payload: { goalId: "gol_1", outcome: "missed" },
    });
  assert.deepEqual(ended(), [ask]);
  assert.equal((await get(h, ask)).archived.why, "The goal it was part of ended (missed).");
  assert.equal((await get(h, work)).archived, undefined);
  assert.equal((await get(h, other)).archived, undefined);
  assert.deepEqual(ended(), [], "a second delivery changes nothing");
});

test("a request a goal's end put away says why on the task and in what the Space did, and one press puts it back for good: a redelivered event never puts it away again", async () => {
  const h = harness();
  const ask = await mk(h, { kind: "answer", title: "Which budget?", source: { kind: "goal", id: "gol_1" } });
  const ended = (): string[] =>
    onGoalEnded(h.ctxFor("tasks.archive", svc), {
      name: "goal.ended",
      payload: { goalId: "gol_1", outcome: "stopped" },
    });
  assert.deepEqual(ended(), [ask]);
  const news = (await h.call("tasks.changes", { since: 0 }, { id: alice.id })) as {
    items: { taskId: string; why: string }[];
  };
  assert.deepEqual(
    news.items.map((i) => [i.taskId, i.why]),
    [[ask, "The goal it was part of ended (stopped)."]],
  );
  await h.call("tasks.unarchive", { taskId: ask }, me);
  assert.deepEqual(ended(), [], "the same event again leaves it alone");
  assert.equal((await get(h, ask)).archived, undefined);
});

const T1 = "thr_t1";
const T2 = "thr_t2";

test("a chat erased for good is forgotten by every task that pointed at it, also a finished one; a closed chat stays linked", async () => {
  const h = harness();
  const open = await mk(h, { title: "Write the letter" });
  const finished = await mk(h, { title: "Read the letter" });
  const other = await mk(h, { title: "Another letter" });
  const link = (id: string, threadId: string): void => {
    const t = allTasks(h.db, "c.id = ?", id)[0]!;
    t.threadId = threadId;
    t.workerThread = `${threadId}w`;
    saveTask(h.db, t);
  };
  link(open, T1);
  link(finished, T1);
  link(other, T2);
  await h.call("tasks.transition", { taskId: finished, to: "canceled" }, me);
  await chat(h, "thread.closed", T1);
  assert.equal((await get(h, open)).threadId, T1, "a closed chat can still be opened");
  await chat(h, "thread.erased", T1);
  await chat(h, "thread.erased", `${T1}w`);
  for (const id of [open, finished]) {
    const t = await get(h, id);
    assert.equal(t.threadId, undefined);
    assert.equal(t.workerThread, undefined);
  }
  assert.equal((await get(h, other)).threadId, T2);
  // the next chat is asked for under a name the erased one did not have, so it is not answered with the dead chat
  const keys: string[] = [];
  const ctx = h.ctxFor("tasks.archive", svc);
  ctx.call = async (cap: string, input: unknown): Promise<unknown> => {
    if (cap === "chat.start") keys.push((input as { idempotencyKey: string }).idempotencyKey);
    return { thread: { threadId: "thr_new" } };
  };
  await ensureThread(ctx, allTasks(h.db, "c.id = ?", open)[0]!);
  assert.deepEqual(keys, [`task-thread:${open}:${T1}`]);
});

test("a fresh start tells tasks itself which chats went, so a task lets go of its chat also when the event is never read", async () => {
  const h = harness();
  const [gone, kept] = [await mk(h, { title: "Write the letter" }), await mk(h, { title: "Another letter" })];
  for (const [id, threadId] of [[gone, T1], [kept, T2]] as const) saveTask(h.db, { ...allTasks(h.db, "c.id = ?", id)[0]!, threadId });
  const tell = () => hostCalls["tasks.chats_gone"](h.ctxFor("tasks.archive", svc), { ids: ["chn_a", T1] });
  tell();
  tell();
  assert.equal((await get(h, gone)).threadId, undefined);
  assert.equal((await get(h, kept)).threadId, T2);
});
