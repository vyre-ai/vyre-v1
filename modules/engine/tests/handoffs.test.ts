// A message nobody picks up (DESIGN-AGENTS-2.0 part 4): it is tried again, then the chat's lead hears it, then a person. Each step is taken once, also when the server stops in between.
import { lineId } from "../../../lib/line-id.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { sqlMessages, sqlQueue } from "../projections.ts";
import { sweepHandoffs } from "../handoffs.ts";
import { saveBaton } from "../handlers/task-baton.ts";

const MIN = 60_000;
const T = "thr_shop";

function world(o: { lead?: string | null; closed?: boolean } = {}) {
  const h = harness();
  let t = 0;
  const q = sqlQueue(h.ctx.db, () => t);
  const messages = sqlMessages(h.ctx.db, () => t);
  const lead = o.lead === undefined ? "agt_lena" : o.lead;
  const closed = o.closed === true;
  const sent: Array<{ cap: string; input: Record<string, unknown>; as?: string }> = [];
  const retried: string[] = [];
  let down = false;
  let n = 0;
  const put = (agentId = "agt_dex", by: "person" | "agent" | "host" = "person", from = "usr_dana", id = `msg_${++n}`): number => {
    messages.append({
      id,
      threadId: T,
      author: by === "person" ? { kind: "person", id: from } : { kind: "agent", id: by === "host" ? "svc_host" : "agt_other" },
      mentions: [],
      depth: 0,
      body: "the secret plan",
    });
    return q.enqueue({
      threadId: T,
      kind: "message",
      messageId: id,
      agentId,
      from,
      priority: 0,
      enqueuedAt: t,
      routine: false,
      steer: false,
    }).qseq;
  };
  const sweep = (): Promise<string[]> =>
    sweepHandoffs({
      db: h.ctx.db,
      now: () => t,
      retry: async (threadId) => void retried.push(threadId),
      host: {
        call: async (cap: string, input: unknown, as?: string) => {
          if (cap === "agents.get") return { agent: { name: "Dex" } };
          if (down) throw new Error("not now");
          if (closed && cap === "chat.waiting_line") throw new Error("This chat is closed.");
          sent.push({ cap, input: input as Record<string, unknown>, ...(as ? { as } : {}) });
          return cap === "chat.waiting_line" ? { told: lead !== null && lead !== (input as { agentId: string }).agentId } : {};
        },
      },
    });
  return {
    q,
    put,
    sweep,
    sent,
    retried,
    db: h.ctx.db,
    at: (min: number) => void (t = min * MIN),
    down: (v: boolean) => void (down = v),
    caps: () => sent.map((s) => s.cap),
  };
}

test("a person's message nobody starts on: tried again after 5 minutes, then the lead, then the person, each once", async () => {
  const w = world();
  w.put();
  w.at(4);
  await w.sweep();
  assert.deepEqual([w.retried, w.caps()], [[], []], "inside the limit nothing happens");
  w.at(5);
  await w.sweep();
  assert.deepEqual([w.retried, w.caps()], [[T], []], "tried again, and nobody is told yet");
  w.at(6);
  await w.sweep();
  await w.sweep();
  assert.deepEqual(w.caps(), ["chat.waiting_line"]);
  const { as, input } = w.sent[0]!;
  assert.equal(as, undefined, "asked by the server itself, never in the person's name");
  const { key, ...line } = input;
  assert.deepEqual(line, { threadId: T, agentId: "agt_dex", name: "Dex", personId: "usr_dana", minutes: 5 });
  assert.equal(typeof key, "string");
  w.at(10);
  await w.sweep();
  assert.equal(w.sent.length, 1, "the lead gets its own time first");
  w.at(11);
  await w.sweep();
  w.at(60);
  await w.sweep();
  assert.deepEqual(w.caps(), ["chat.waiting_line", "tasks.create"]);
  const task = w.sent[1]!.input;
  assert.deepEqual([task["kind"], task["assigned"]], ["unblock", { kind: "person", id: "usr_dana" }]);
  assert.deepEqual(w.retried, [T]);
  assert.doesNotMatch(JSON.stringify(w.sent), /secret plan/, "a notice never repeats what the message says");
});

test("between agents the limit is 30 minutes", async () => {
  const w = world();
  w.put("agt_dex", "agent");
  w.at(29);
  await w.sweep();
  assert.deepEqual(w.retried, []);
  w.at(30);
  await w.sweep();
  assert.deepEqual(w.retried, [T]);
});

test("ten waiting messages make one notice, and one that comes later joins it", async () => {
  const w = world();
  for (let i = 0; i < 10; i++) w.put();
  w.at(5);
  await w.sweep();
  w.at(6);
  await w.sweep();
  w.put();
  for (const m of [11, 12, 17, 18, 40]) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps(), ["chat.waiting_line", "tasks.create"]);
});

test("a message that was picked up after the second try tells nobody", async () => {
  const w = world();
  w.put();
  w.at(5);
  await w.sweep();
  w.q.dequeue(T);
  w.at(90);
  await w.sweep();
  assert.deepEqual(w.caps(), []);
});

test("with no other agent leading the chat, the person hears it at once", async () => {
  for (const lead of [null, "agt_dex"]) {
    const w = world({ lead });
    w.put();
    w.at(5);
    await w.sweep();
    w.at(6);
    await w.sweep();
    assert.deepEqual(w.caps(), ["chat.waiting_line", "tasks.create"]);
  }
});

test("an agent that is busy in the chat: the lead hears it, the person only when the work ended and nothing happened", async () => {
  const w = world();
  const running = w.put();
  w.q.dequeue(T);
  w.put();
  for (const m of [5, 6, 11, 50]) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps(), ["chat.waiting_line"]);
  w.q.setState(T, running, "done");
  w.at(51);
  await w.sweep();
  assert.deepEqual(w.caps(), ["chat.waiting_line", "tasks.create"]);
});

test("the lead does not answer either: its own waiting line makes no second task", async () => {
  const w = world();
  w.put();
  w.at(5);
  await w.sweep();
  w.at(6);
  await w.sweep();
  w.put("agt_lena");
  for (const m of [11, 12, 13, 30]) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps(), ["chat.waiting_line", "tasks.create", "chat.waiting_line"], "the third asks who leads, and there is no other");
});

test("a notice that could not be sent is sent later; one sent just before a stop carries the same key", async () => {
  const w = world();
  w.put();
  w.at(5);
  await w.sweep();
  w.down(true);
  w.at(6);
  await w.sweep();
  assert.equal(w.sent.length, 0);
  w.down(false);
  w.at(7);
  await w.sweep();
  w.db.run("UPDATE engine_thread_queue SET lead_told_at = NULL"); // the server stopped after the post and before it was written down
  w.put();
  w.at(12);
  await w.sweep();
  assert.equal(w.sent.length, 2);
  assert.deepEqual(w.sent[0], w.sent[1], "the same key and the same words, so chat keeps one");
});

test("when the lead can not be told, as in a closed chat, a person hears it at once and only once", async () => {
  const w = world({ closed: true });
  w.put();
  for (let m = 0; m <= 240; m++) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps(), ["tasks.create"]);
});

test("work that waits for a full AI plan is not late while it waits, only when it does not start after that", async () => {
  const w = world();
  const qseq = w.put();
  w.db.run("UPDATE engine_thread_queue SET held_until = ? WHERE qseq = ?", 60 * MIN, qseq);
  for (const m of [6, 30, 60, 64]) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual([w.retried, w.caps()], [[], []]);
  w.at(65);
  await w.sweep();
  assert.deepEqual(w.retried, [T]);
});

test("a lead that does not start on a stopped task adds no second notice: the task itself goes to the person", async () => {
  const w = world();
  w.put("agt_lena", "host", "usr_dana", lineId(T, "waiting:baton:tsk_t1:s:0"));
  saveBaton(w.db, { taskId: "tsk_t1", sig: "s", woken: ["agt_dex"], answered: [], threadId: T, wokeAt: 0, leadToldAt: 0 });
  for (let m = 0; m <= 240; m++) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps(), []);
});

test("another waiting line in the same chat is still told to a person, beside a stopped task", async () => {
  const w = world();
  w.put("agt_lena", "host", "usr_dana", lineId(T, "waiting:baton:tsk_t1:s:0"));
  w.put("agt_lena", "host");
  saveBaton(w.db, { taskId: "tsk_t1", sig: "s", woken: ["agt_dex"], answered: [], threadId: T, wokeAt: 0, leadToldAt: 0 });
  for (let m = 0; m <= 240; m++) {
    w.at(m);
    await w.sweep();
  }
  assert.deepEqual(w.caps().filter((c) => c === "tasks.create"), ["tasks.create"]);
});
