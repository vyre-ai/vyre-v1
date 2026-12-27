// A private thread of a project carries on with its people in it. When they cannot be let in, the try leaves nothing: no thread, no line in the talk, and those who keep something by thread are told it is gone.
import test from "node:test";
import assert from "node:assert/strict";
import { continueFrom } from "../handlers/continue.ts";
import type { ContinueInput } from "../handlers/continue.ts";
import { handoff } from "../handlers/g24d.ts";
import { continueSeated, seatOrTakeBack } from "../handlers/continue-seated.ts";
import { thread } from "../handlers/thread.ts";
import { addAgent, addMember, ensure, insertMessage, insertThread, membersOf } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { DANA, LEO, MAYA, harness } from "../fixtures/harness.ts";

function world(door: () => unknown, who: (id: string) => unknown = () => ({ principal: { kind: "person", status: "active" } })) {
  const keys: unknown[] = [];
  const hn = harness({
    calls: {
      "access.reach_grant": door,
      "access.principals.get": (i) => who((i["principal"] as { id: string }).id),
      "files.resolve": () => ({ kind: "none" }),
      // the host runs it as a call of its own, made by this same capability
      "threads.continue_from": (i) => {
        keys.push(i["idempotencyKey"]);
        return continueFrom(hn.ctx, i as unknown as ContinueInput, { alone: true });
      },
    },
  });
  const late: string[] = [];
  const ctx: ChatCtx = {
    ...hn.ctx,
    emit(name, subject, payload, opts) {
      if (opts?.afterFailure === true) late.push(name);
      return hn.ctx.emit(name, subject, payload);
    },
  };
  ensure(hn.db);
  const from = insertThread(hn.ctx, { kind: "chat", starter: DANA, listed: true, projectId: "prj_alpha", reach: "people" });
  addMember(hn.ctx, from.id, DANA, "owner");
  addMember(hn.ctx, from.id, MAYA);
  const said = insertMessage(hn.ctx, from.id, { author: DANA, kind: "text", body: "About pay" });
  const count = () => [hn.rows("SELECT id FROM chat_thread").length, hn.rows("SELECT id FROM chat_message").length];
  return { hn, ctx, late, keys, count, input: { threadId: from.id, messageId: said.id } };
}

test("everybody in the private thread is in the one that carries on from it, and the talk says so once", async () => {
  const w = world(() => ({ given: 1, taken: 0 }));
  const { thread } = await continueSeated(w.ctx, w.input);
  assert.deepEqual(membersOf(w.hn.db, String(thread["threadId"])).sort(), [DANA, MAYA].sort());
  assert.equal(membersOf(w.hn.db, String(thread["threadId"])).includes(LEO), false);
  assert.deepEqual(w.count(), [2, 2], "one new thread, one line");
});

test("when its people cannot be let in, nothing is left behind and the door hears that the thread is gone", async () => {
  const w = world(() => {
    throw new Error("the door is shut");
  });
  await assert.rejects(() => continueSeated(w.ctx, w.input), /the door is shut/);
  assert.deepEqual(w.count(), [1, 1]);
  assert.deepEqual(w.late, ["thread.erased"], "told although the call failed");
});

test("the call it makes always has a key of its own, also when the caller gave none", async () => {
  const w = world(() => ({ given: 1, taken: 0 }));
  await continueSeated(w.ctx, w.input);
  await continueSeated(w.ctx, { ...w.input, idempotencyKey: "k1" });
  assert.equal(typeof w.keys[0], "string");
  assert.equal(w.keys[1], "k1:thread");
});

test("somebody who is suspended or gone is left out, and does not stop the others from replying", async () => {
  for (const answer of [() => ({ principal: { kind: "person", status: "suspended" } }), () => { throw Object.assign(new Error("no such person"), { error: { code: "validation.not_found" } }); }]) {
    const w = world(() => ({ given: 0, taken: 0 }), (id) => (id === MAYA ? answer() : { principal: { kind: "person", status: "active" } }));
    const { thread: t } = await continueSeated(w.ctx, w.input);
    assert.deepEqual(membersOf(w.hn.db, String(t["threadId"])), [DANA]);
    assert.deepEqual(w.count(), [2, 2]);
  }
});

test("when it can not be asked who is active, nothing is made", async () => {
  const w = world(() => ({ given: 1, taken: 0 }), () => {
    throw new Error("nobody answers");
  });
  await assert.rejects(() => continueSeated(w.ctx, w.input), /nobody answers/);
  assert.deepEqual(w.count(), [1, 1]);
});

test("replies to one message at the same moment end in one thread, with one line about it", async () => {
  const w = world(async () => {
    await new Promise((r) => setImmediate(r));
    return { given: 1, taken: 0 };
  });
  const maya = { ...w.ctx, principal: { kind: "person" as const, id: MAYA } };
  const all = await Promise.all([thread(w.ctx, w.input), thread(maya, w.input), thread(w.ctx, w.input)]);
  assert.equal(new Set(all.map((r) => String(r.thread["threadId"]))).size, 1);
  assert.deepEqual(w.count(), [2, 2]);
});

test("a reply is never sent to a thread that is still being made and is then taken away", async () => {
  let asked = 0;
  let refuse = (): void => undefined;
  const w = world(() => (++asked === 1 ? new Promise((_, no) => (refuse = () => no(new Error("the door is shut")))) : { given: 1, taken: 0 }));
  const first = thread(w.ctx, w.input);
  while (asked === 0) await new Promise((r) => setImmediate(r));
  const { thread: t } = await thread({ ...w.ctx, principal: { kind: "person", id: MAYA } }, w.input);
  refuse();
  await assert.rejects(() => first, /the door is shut/);
  assert.equal(w.hn.rows("SELECT id FROM chat_thread WHERE id = ?", String(t["threadId"])).length, 1);
  assert.deepEqual(w.count(), [2, 2]);
});

test("carrying on in a new thread on purpose always makes a new one", async () => {
  const w = world(() => ({ given: 1, taken: 0 }));
  const a = await continueSeated(w.ctx, w.input);
  const b = await continueSeated(w.ctx, w.input);
  assert.notEqual(a.thread["threadId"], b.thread["threadId"]);
});

test("a thread somebody wrote in is never taken away, also when its people cannot be let in", async () => {
  const w = world(() => {
    throw new Error("the door is shut");
  });
  const half = insertThread(w.hn.ctx, { kind: "thread", title: "Review", starter: DANA, listed: true, projectId: "prj_alpha", reach: "people", parentThreadId: w.input.threadId });
  addMember(w.hn.ctx, half.id, DANA, "owner");
  insertMessage(w.hn.ctx, half.id, { author: DANA, kind: "text", body: "Do not lose this" });
  await assert.rejects(() => seatOrTakeBack(w.ctx, half.id, [MAYA]), /the door is shut/);
  assert.equal(w.hn.rows("SELECT id FROM chat_message WHERE body = ?", "Do not lose this").length, 1);
  assert.deepEqual(membersOf(w.hn.db, half.id), [DANA], "and nobody is in it whom the door did not let in");
});

test("work handed on again after a stop half way: who was suspended since is taken out, who was added stays, and what was written is kept", async () => {
  let maya = "active";
  let shut = true;
  const hn = harness({
    calls: {
      "settings.get": () => ({ row: { value: 20 } }),
      "access.reach_grant": () => {
        if (shut) throw new Error("the server went away");
        return { given: 1, taken: 0 };
      },
      "access.principals.get": (i) => ({ principal: { kind: "person", status: (i["principal"] as { id: string }).id === MAYA ? maya : "active" } }),
    },
  });
  ensure(hn.db);
  const from = insertThread(hn.ctx, { kind: "chat", starter: DANA, listed: true, projectId: "prj_alpha", reach: "people" });
  addMember(hn.ctx, from.id, DANA, "owner");
  addMember(hn.ctx, from.id, MAYA);
  addAgent(hn.ctx, from.id, { agentId: "agt_one", mode: "lead", addedBy: DANA });
  const job = { threadId: from.id, toAgentId: "agt_two", note: "Review", idempotencyKey: "k1" };
  const inner = { ...hn.ctx, callerModule: "chat", callerCap: "chat.handoff" } as ChatCtx;
  const half = String((await handoff(inner, { ...job, idempotencyKey: "k1:thread" })).thread["threadId"]);
  // the first try let Maya in; then Leo was added there, and Dana wrote
  addMember(hn.ctx, half, MAYA);
  addMember(hn.ctx, half, LEO);
  insertMessage(hn.ctx, half, { author: DANA, kind: "text", body: "Do not lose this" });
  maya = "suspended";
  shut = false;
  const { thread: t } = await handoff(hn.ctx, job);
  assert.equal(t["threadId"], half);
  assert.deepEqual(membersOf(hn.db, half).filter((p) => p.startsWith("usr_")).sort(), [DANA, LEO].sort());
  assert.deepEqual(hn.rows("SELECT body FROM chat_message WHERE thread = ? ORDER BY threadSeq", half).map((m) => (m as { body: string }).body), ["Do not lose this", "Review"]);
});
