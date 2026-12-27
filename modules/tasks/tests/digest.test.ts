// tasks.digest: what an agent carries each turn. Bound task, parent, siblings and its own work; inside the cap whatever the numbers; the same words give the same hash; and the asker's reach limits it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, bob, bot, bot2, newTask } from "../fixtures/seed.ts";
import { DIGEST_CHARS, hashOf, renderDigest } from "../handlers/digest.ts";

const me = { id: alice.id };
const service = { id: "svc_host", kind: "service" as const };
const ai = (id: string) => ({ kind: "agent" as const, id });
const digest = (
  h: ReturnType<typeof harness>,
  input: Record<string, unknown>,
  who: { id: string; kind?: "service" | "person" | "agent" } = service,
) => h.call("tasks.digest", input, who);

async function planned(h: ReturnType<typeof harness>) {
  const out = await h.call(
    "tasks.plan",
    {
      parent: { title: "Ship uploads", assigned: ai(bot.id) },
      children: [
        { key: "a", title: "Flow", assigned: ai(bot.id) },
        { key: "b", title: "Tests", assigned: ai(bot2.id), dependsOn: ["a"] },
        { key: "c", title: "Links", assigned: ai(bot2.id) },
      ],
      idempotencyKey: "plan",
    },
    me,
  );
  return { parent: out.parent.id as string, a: out.children[0].taskId as string, b: out.children[1].taskId as string };
}

test("an agent hears its own open work, and nothing when it has none", async () => {
  const h = harness();
  assert.equal((await digest(h, { agentId: bot.id })).text, "");
  await planned(h);
  const d = await digest(h, { agentId: bot2.id });
  // named as the agent's own, or it answers a person asking about theirs from this list
  assert.match(d.text, /^Tasks you, the agent, are working on \(2\)\. The person's own tasks are not in this list: look them up with tasks_list\./m);
  assert.match(d.text, /Tests \[to do\]/);
  assert.doesNotMatch(d.text, /Flow/);
});

test("on the task's own thread it hears the task, the parent and the siblings, a finished sibling only as a count", async () => {
  const h = harness();
  const p = await planned(h);
  await h.call("tasks.update", { taskId: p.a, threadId: "thr_bound" }, me);
  await h.call("tasks.transition", { taskId: p.b, to: "canceled" }, me);
  const d = await digest(h, { agentId: bot.id, threadId: "thr_bound" });
  assert.match(d.text, /On this chat: \S+ Flow \[to do\]/);
  assert.match(d.text, /Parent: \S+ Ship uploads/);
  assert.match(d.text, /Siblings \(1 of 2 finished\):/);
  assert.match(d.text, /Links/);
  assert.doesNotMatch(d.text, /Tests/);
});

test("the cap holds at any size and the count says what was left out", () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    id: `tsk_${i}`,
    key: `VY-${i}`,
    title: "A very long title that goes on ".repeat(6),
    state: "doing",
  })) as never[];
  const text = renderDigest({
    bound: many[0],
    parent: many[1],
    siblings: many,
    children: many,
    mine: many.slice(0, 5),
    mineTotal: 500,
  });
  assert.ok(text.length <= DIGEST_CHARS, `${text.length}`);
  assert.ok(text.includes("On this chat:"));
});

test("the same words give the same hash, a change gives another: the digest is sent only when it moved", async () => {
  const h = harness();
  const p = await planned(h);
  const one = await digest(h, { agentId: bot.id });
  assert.equal((await digest(h, { agentId: bot.id })).hash, one.hash);
  await h.call("tasks.update", { taskId: p.a, title: "Flow, renamed" }, me);
  assert.notEqual((await digest(h, { agentId: bot.id })).hash, one.hash);
  assert.equal(hashOf("x"), hashOf("x"));
});

test("a task the asker cannot see stays out, even when the agent holds it", async () => {
  const h = harness();
  await h.call("tasks.create", newTask({ title: "Private matter", assigned: ai(bot.id) }), me);
  assert.match((await digest(h, { agentId: bot.id }, me)).text, /Private matter/);
  assert.doesNotMatch((await digest(h, { agentId: bot.id }, { id: bob.id })).text, /Private matter/);
});

test("a crew job or helper's thread is told which task it is doing; a chat that holds a parent is not", async () => {
  const h = harness();
  const p = await planned(h);
  await h.call("tasks.update", { taskId: p.a, workerThread: "thr_job" }, me);
  await h.call("tasks.update", { taskId: p.parent, threadId: "thr_chat" }, me);
  const job = await digest(h, { agentId: bot.id, threadId: "thr_job" });
  assert.equal(job.boundTaskId, p.a);
  assert.match(job.text, /On this chat: \S+ Flow/);
  const chat = await digest(h, { agentId: bot.id, threadId: "thr_chat" });
  assert.equal(chat.boundTaskId, undefined);
  assert.match(chat.text, /On this chat: \S+ Ship uploads/);
  assert.match(chat.text, /Children \(0 of 3 finished\):/);
});

test("in a chat others read, a task one of them may not open is not in the overview, in no line and no number", async () => {
  const shut = new Set<string>();
  const h = harness({
    closed: (who, r) => who === bob.id && shut.has(r.id ?? ""),
    everyone: () => [alice.id, bob.id],
    calls: {
      "threads.get": (i: { threadId: string }) => ({
        thread: { threadId: i.threadId, kind: "chat", members: [alice.id, ...(i.threadId === "thr_shared" ? [bob.id] : [])].map((id) => ({ kind: "person", id })) },
      }),
    },
  });
  const p = await planned(h);
  const secret = (await h.call("tasks.create", newTask({ title: "Zebra papers", assigned: ai(bot.id) }), me)).task.id as string;
  await h.call("tasks.update", { taskId: p.a, workerThread: "thr_shared" }, me);
  const at = (threadId: string, who: object = me): Promise<{ text: string }> => digest(h, { agentId: bot.id, threadId }, who as never);
  const open = (await at("thr_shared")).text;
  assert.match(open, /Zebra papers/);
  assert.match(open, /Siblings \(0 of 2 finished\)/);
  for (const id of [secret, p.parent, p.b]) shut.add(id);
  const less = (await at("thr_shared")).text;
  assert.match(less, /On this chat: \S+ Flow/, "the task it is there for stays");
  assert.match(less, /Siblings \(0 of 1 finished\)/);
  assert.doesNotMatch(less, /Zebra|Ship uploads|Tests|working on/);
  assert.match((await at("thr_alone")).text, /Zebra papers/, "alone with the agent nothing changes");
  shut.add(p.a);
  shut.delete(p.b);
  const asked = (await h.call("tasks.digest", { threadId: "thr_shared" }, { id: bot.id, kind: "agent", actingFor: alice.id, thread: "thr_shared" } as never)) as { text: string; boundTaskId?: string };
  assert.doesNotMatch(asked.text, /On this chat|Flow|Siblings|Parent/, "the closed task this chat is for is not named, nor what stands around it");
  assert.equal(asked.boundTaskId, undefined);
  assert.equal(((await digest(h, { agentId: bot.id, threadId: "thr_shared" })) as { boundTaskId?: string }).boundTaskId, p.a, "the server still knows which task it is");
  shut.delete(p.a);
  shut.add(p.b);
  // the agent asks itself, in its chat, and names no chat or another one
  for (const input of [{}, { threadId: "thr_alone" }])
    assert.doesNotMatch((await digest(h, input, { id: bot.id, kind: "agent", actingFor: alice.id, thread: "thr_shared" } as never)).text, /Zebra/);
});
test("in a chat others read, a job one of them may not open is not named; which job the chat is for is still told", async () => {
  const hidden = new Set<string>();
  const h = harness({
    everyone: () => [alice.id, bob.id],
    closed: (who, r) => who === bob.id && hidden.has(String(r.id)),
    calls: {
      "threads.get": (i: unknown) => {
        const both = (i as { threadId: string }).threadId === "thr_both";
        return { thread: { kind: "chat", starter: alice.id, members: (both ? [alice.id, bob.id] : [alice.id]).map((id) => ({ kind: "person", id })) } };
      },
    },
  });
  const p = await planned(h);
  await h.call("tasks.update", { taskId: p.a, workerThread: "thr_both" }, me);
  const told = (threadId: string) => digest(h, { agentId: bot.id, threadId }, me);
  const open = (await told("thr_both")).text;
  for (const name of [/Flow/, /Ship uploads/, /Links/, /Tests/]) assert.match(open, name);
  for (const id of [p.a, p.b]) hidden.add(id);
  const both = await told("thr_both");
  assert.equal(both.boundTaskId, p.a);
  assert.doesNotMatch(both.text, /Flow|Tests/);
  assert.doesNotMatch(both.text, /Siblings|Links/, "what stands around it would tell that there is one");
  assert.match(both.text, /Ship uploads/, "its own open work is still told");
  assert.match((await told("thr_alone")).text, /Tasks you, the agent, are working on \(2\)[\s\S]*Flow/);
  hidden.add(p.parent);
  assert.doesNotMatch((await told("thr_both")).text, /Ship|working on/);
});
