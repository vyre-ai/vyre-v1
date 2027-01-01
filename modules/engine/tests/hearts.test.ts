// A heart waits here until memory has read it: it is kept through a restart, tried again a few times, paid only by the person who gave it, and dropped when it is taken back.
import test from "node:test";
import assert from "node:assert/strict";
import { HEART_WAIT_MS, noteHeart, noteHeartGone, sweepHearts } from "../handlers/hearts.ts";
import { harness } from "../fixtures/harness.ts";
import type { EngineCtx } from "../projections.ts";

const DAY = 86_400_000;
const DANA = "usr_dana";
const ACCOUNT = { ref: "#Dana", driver: "openrouter", kind: "api_key" };

function rig() {
  const h = harness();
  const ctx = h.ctx as EngineCtx;
  const asked: Array<{ cap: string; input: Record<string, unknown>; as: string | undefined }> = [];
  const answers: Record<string, (i: Record<string, unknown>) => unknown> = {
    "chat.message.get": (i) => {
      assert.deepEqual(i, { threadId: "thr_a", messageId: "msg_2" }, "the real call wants the chat and the message");
      return { message: { author: { kind: "agent", id: "agt_mira" } } };
    },
    "engine.account.resolve": () => ({ accountRef: ACCOUNT.ref, payer: DANA, reason: "starter" }),
    "engine.accounts.list": () => ({ accounts: [ACCOUNT] }),
    "memory.hearts.learn": () => ({ kept: true }),
  };
  const call = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    asked.push({ cap, input: input as Record<string, unknown>, as });
    return answers[cap]!(input as Record<string, unknown>);
  };
  const heart = (removed = false, e: Record<string, unknown> = {}): void => {
    noteHeart(ctx, {
      at: h.clock.t,
      actor: DANA,
      payload: { messageId: "msg_2", threadId: "thr_a", emoji: "\u2764\uFE0F", removed },
      ...e,
    } as never);
  };
  const rows = () => ctx.db.all("SELECT * FROM engine_hearts") as Array<Record<string, unknown>>;
  const learns = () => asked.filter((a) => a.cap === "memory.hearts.learn");
  const later = (ms = HEART_WAIT_MS + 1): void => void (h.clock.t += ms);
  return { h, ctx, asked, answers, call, heart, rows, learns, later };
}

test("a heart is handed to memory once, as the person who gave it, on their own account", async () => {
  const { ctx, call, heart, rows, learns, asked, later } = rig();
  heart();
  await sweepHearts(ctx, call);
  assert.equal(learns().length, 0, "a tap taken back at once costs nothing");
  later();
  await sweepHearts(ctx, call);
  await sweepHearts(ctx, call);
  assert.deepEqual(learns(), [
    { cap: "memory.hearts.learn", input: { threadId: "thr_a", messageId: "msg_2", account: { ...ACCOUNT, payer: DANA } }, as: DANA },
  ]);
  assert.ok(asked.every((a) => a.as === DANA));
  assert.equal(rows().length, 0);
});

test("taken back before it was read, or its answer deleted: memory is never asked", async () => {
  const { ctx, call, heart, learns, later } = rig();
  heart();
  heart(true);
  heart();
  noteHeartGone(ctx, { payload: { messageId: "msg_2", threadId: "thr_a" } });
  later();
  await sweepHearts(ctx, call);
  assert.equal(learns().length, 0);
});

test("the server stops while the AI reads: the heart is still there and is tried again", async () => {
  const { ctx, call, answers, heart, rows, learns, later } = rig();
  heart();
  later();
  answers["memory.hearts.learn"] = () => new Promise(() => undefined); // never comes back: the server is gone
  void sweepHearts(ctx, call);
  await new Promise((r) => setImmediate(r));
  assert.equal(rows().length, 1);
  answers["memory.hearts.learn"] = () => ({ kept: true });
  later(DAY / 24);
  await sweepHearts(ctx, call);
  assert.equal(learns().length, 2);
  assert.equal(rows().length, 0);
});

test("memory says later, or fails: tried again with longer waits, and given up after five", async () => {
  const { ctx, call, answers, heart, rows, learns, later } = rig();
  let n = 0;
  answers["memory.hearts.learn"] = () => {
    if (++n % 2) throw new Error("gone");
    return { kept: false, why: "later" };
  };
  heart();
  later();
  await sweepHearts(ctx, call);
  await sweepHearts(ctx, call);
  assert.equal(learns().length, 1, "not at once again");
  for (let i = 0; i < 10; i++) {
    later(2 * 3_600_000);
    await sweepHearts(ctx, call);
  }
  assert.equal(learns().length, 5);
  assert.equal(rows().length, 0);
});

test("a heart given again while the first is being read is kept for its own turn", async () => {
  const { ctx, call, answers, heart, rows, later } = rig();
  heart();
  later();
  answers["memory.hearts.learn"] = () => {
    later(5);
    heart(true);
    heart();
    return { kept: false, why: "nothing" };
  };
  await sweepHearts(ctx, call);
  assert.equal(rows().length, 1);
});

test("hearts older than a day, from a guest, by an agent, or another emoji are not taken in", () => {
  const { h, heart, rows } = rig();
  heart(false, { at: h.clock.t - DAY - 1 });
  heart(false, { outsider: true });
  heart(false, { byAgent: { agentId: "agt_mira", person: DANA } });
  heart(false, { actor: "agt_mira" });
  heart(false, { payload: { messageId: "msg_2", threadId: "thr_a", emoji: "\u{1F44D}", removed: false } });
  assert.equal(rows().length, 0);
});

test("no account of their own, one somebody else pays, or a person's message: no AI and no second try", async () => {
  for (const set of [
    { "engine.account.resolve": () => ({ accountRef: null, payer: null, reason: "none" }) },
    { "engine.account.resolve": () => ({ accountRef: ACCOUNT.ref, payer: "usr_omar", reason: "starter" }) },
    { "engine.account.resolve": () => ({ accountRef: ACCOUNT.ref, payer: DANA, reason: "starter", needsYes: true }) },
    { "chat.message.get": () => ({ message: { author: { kind: "person", id: "usr_omar" } } }) },
  ]) {
    const { ctx, call, answers, heart, rows, learns, later } = rig();
    Object.assign(answers, set);
    heart();
    later();
    await sweepHearts(ctx, call);
    assert.equal(learns().length, 0);
    assert.equal(rows().length, 0);
  }
});

test("without a host half the heart waits, and nothing throws", async () => {
  const { ctx, heart, rows, later } = rig();
  heart();
  later();
  await sweepHearts(ctx, null);
  assert.equal(rows().length, 1);
});
