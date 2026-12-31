// Several messages that wait for one agent are read in one turn (DESIGN-AGENTS-2.0 part 4): what the saved queue keeps of that, and what a person and the Gate see of it.
import test from "node:test";
import assert from "node:assert/strict";
import { extraHandlers } from "../handlers/extra/index.ts";
import { roundGet } from "../handlers/round.ts";
import { harness } from "../fixtures/harness.ts";
import { ensure, sqlQueue } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";

const T = "thr_wake";
const A = "agt_dex";
const DANA = "usr_dana";

function world() {
  const h = harness({ threads: [{ threadId: T, agents: [] }] });
  let t = 1_000;
  const q = sqlQueue(h.ctx.db, () => t);
  let seq = 0;
  /** One message of a person in the queue; `typed: false` is a line written in their name. */
  const put = (id: string, typed = true): number => {
    h.ctx.db.run(
      "INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at) VALUES (?, ?, ?, 'person', ?, '[]', 0, 'x', ?)",
      id,
      T,
      ++seq,
      DANA,
      t,
    );
    if (typed) h.ctx.db.run("INSERT INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, ?)", id, T, t);
    return q.enqueue({
      threadId: T,
      kind: "message",
      messageId: id,
      agentId: A,
      from: DANA,
      priority: 0,
      enqueuedAt: t,
      routine: false,
      steer: false,
    }).qseq;
  };
  const row = (qseq: number): unknown => {
    const r = h.ctx.db.all(
      "SELECT state, folded_into, seen_at, picked_at, done_at FROM engine_thread_queue WHERE thread_id = ? AND qseq = ?",
      T,
      qseq,
    )[0] as Record<string, unknown>;
    return [r["state"], r["folded_into"], r["seen_at"], r["picked_at"], r["done_at"]];
  };
  const askedBy = async (): Promise<unknown> =>
    (
      (await extraHandlers["engine.turn.asked_by"](
        { ...h.ctx, principal: { kind: "agent", id: A }, actingFor: DANA, thread: T, depth: 1 } as EngineCtx,
        {},
      )) as { askedBy?: { messageIds: string[] } }
    ).askedBy?.messageIds;
  const round = async (id: string): Promise<unknown> => {
    const ctx = {
      ...h.ctx,
      principal: { kind: "person", id: DANA },
      call: async () => ({ agent: {} }),
    } as unknown as EngineCtx;
    return (await roundGet(ctx, { threadId: T, messageIds: [id] })).rounds[0]?.agents[0]?.state;
  };
  ensure(h.ctx.db);
  return { h, q, put, row, askedBy, round, at: (n: number) => void (t = n) };
}

test("a message read in a newer one's turn is seen, picked up and done when that turn is", () => {
  const w = world();
  const [a, b] = [w.put("m1"), w.put("m2")];
  w.at(2_000);
  w.q.fold(T, b, [a]);
  assert.deepEqual(w.row(a), ["consumed", b, 2_000, null, null]);
  assert.equal(w.q.list(T).find((r) => r.qseq === a)?.into, b);
  w.q.dequeue(T);
  w.at(3_000);
  w.q.touch(T, b);
  w.at(4_000);
  w.q.setState(T, b, "done");
  assert.deepEqual(w.row(a), ["consumed", b, 2_000, 3_000, 4_000]);
});

test("folded again into a newer one, what was read with it goes along; back in the queue it stands alone", () => {
  const w = world();
  const [a, b, c] = [w.put("m1"), w.put("m2"), w.put("m3")];
  w.q.fold(T, b, [a]);
  w.q.fold(T, c, [b]);
  assert.deepEqual(
    w.q.list(T).map((r) => r.into),
    [c, c, undefined],
  );
  w.q.setState(T, a, "queued");
  assert.deepEqual(
    w.q.list(T).map((r) => [r.state, r.into]),
    [
      ["queued", undefined],
      ["consumed", c],
      ["queued", undefined],
    ],
  );
});

test("who asked for the turn: every message that is read in it", async () => {
  const w = world();
  const [a, b] = [w.put("m1"), w.put("m2")];
  w.q.fold(T, b, [a]);
  w.q.dequeue(T);
  assert.deepEqual(await w.askedBy(), ["m2", "m1"]);
});

test("a line the person did not type is read in the same turn: the turn is not taken as asked by them", async () => {
  const w = world();
  const [a, b] = [w.put("m1", false), w.put("m2")];
  w.q.fold(T, b, [a]);
  w.q.dequeue(T);
  assert.equal(await w.askedBy(), undefined);
});

test("on the screen a message read in a newer one's turn is as far as that turn", async () => {
  const w = world();
  const [a, b] = [w.put("m1"), w.put("m2")];
  w.q.fold(T, b, [a]);
  assert.equal(await w.round("m1"), "waiting");
  w.q.dequeue(T);
  assert.equal(await w.round("m1"), "working");
  w.q.setState(T, b, "done");
  assert.equal(await w.round("m1"), "replied");
});

test("a failed turn that is tried again reads all its messages again", async () => {
  const w = world();
  const [a, b] = [w.put("m1"), w.put("m2")];
  w.q.fold(T, b, [a]);
  const { turn } = extraHandlers["engine.turn.start"](w.h.server, {
    threadId: T,
    agentId: A,
    qseq: b,
    placement: "host",
    engine: "anthropic",
    model: "m",
  }) as { turn: { turnId: string } };
  extraHandlers["engine.turn.finish"](w.h.server, { turnId: turn.turnId, outcome: "failed" });
  assert.notEqual((w.row(a) as unknown[])[4], null, "the message is done with the turn");
  await extraHandlers["engine.turn.retry"](w.h.ctx, { turnId: turn.turnId });
  const again = w.q.list(T).at(-1)!;
  assert.equal(again.messageId, "m2");
  assert.equal(w.q.list(T).find((r) => r.qseq === a)?.into, again.qseq);
});

test("the save that joins two messages fails half way: both still wait as they were, and the next start reads both", async () => {
  const db = openDb(":memory:");
  let broken = false;
  let failed = 0;
  const h = harness({
    raw: {
      ...db,
      // the second half of the save: the row that carries the turn is marked running
      run: (sql, ...args) => {
        if (broken && sql.startsWith("UPDATE engine_thread_queue") && args[0] === "running") {
          failed++;
          throw new Error("the disk is full");
        }
        return db.run(sql, ...args);
      },
    },
  });
  const q = sqlQueue(h.ctx.db, () => h.clock.t);
  const thread = { id: T, kind: "chat" as const, starter: DANA, agents: [{ id: A, mode: "lead" as const }] };
  let open = (): void => {};
  const held = new Promise<void>((r) => void (open = r));
  const p = scriptedProvider({
    script: [{ type: "text", text: "ok" }, { type: "done" }],
    beforeEvent: async (i) => {
      if (i === 0) await held;
    },
  });
  const base = { openSession: p.openSession, schedule: () => () => {}, atomic: h.ctx.db.batch! };
  const first = h.runtime(base);
  first.openThread(thread);
  const say = (body: string) => first.receive({ threadId: T, author: { kind: "person", id: DANA }, body });
  say("start");
  while (p.sends() === 0) await new Promise((r) => setImmediate(r));
  say("one");
  say("two");
  broken = true;
  open();
  await assert.rejects(first.idle(T), /the disk is full/);
  assert.equal(failed, 1);
  assert.deepEqual(
    q.list(T).map((r) => [r.state, r.into]),
    [
      ["done", undefined],
      ["queued", undefined],
      ["queued", undefined],
    ],
  );
  broken = false;
  h.advance(60_000);
  const next = h.runtime({ ...base, holder: "host:next" });
  next.openThread(thread);
  next.recover(T);
  await next.idle(T);
  assert.deepEqual(
    p.sessions
      .flatMap((s) => s.inputs)
      .slice(1)
      .map((i) => [...(i.waiting ?? []), i.trigger].map((m) => m?.body)),
    [["one", "two"]],
  );
});
