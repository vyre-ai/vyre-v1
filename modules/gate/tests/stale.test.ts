// A held act nothing needs any more leaves as Not sent: when its chat or task closed. The call is never sent, the task closes, and the agent hears the denial with the plain reason.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { NOTE_CHAT, NOTE_TASK, expireStaleHolds } from "../handlers/stale.ts";
import { findHold } from "../projections.ts";
import { consumers } from "../impl.ts";

const svc = { id: "svc_host", kind: "service" as const };
const DAY = 24 * 3_600_000;
const park = (h: ReturnType<typeof harness>, n: number, over: Record<string, unknown> = {}) =>
  h.call(
    "gate.park",
    parkInput({
      input: { to: [`pat${n}@acme.test`], subject: `Retainer ${n}`, body: "Dear Pat." },
      payloadHash: `ph_${n}`,
      decisionId: `dec_${n}`,
      ...over,
    }),
    as(bot),
  );

test("an ask nobody answered is still waiting weeks later: time alone never says yes or no", async () => {
  const h = harness();
  h.callee("threads.open_state", () => ({ exists: true, closed: false }));
  h.callee("tasks.get", () => ({ task: { state: "todo" } }));
  const old = await park(h, 1, { threadId: "thr_1" });
  h.advance(30 * DAY);
  assert.deepEqual(await expireStaleHolds(h.ctxFor(null, svc)), { dropped: 0 });
  assert.equal(findHold(h.db, old.holdId)!.state, "held");
  assert.ok(!/gate|hold/i.test(NOTE_CHAT + NOTE_TASK), "no internal words in what people and agents read");
});

test("an approval whose chat was closed or gone, or whose task was closed, expires at once", async () => {
  const h = harness();
  h.callee("threads.open_state", (i: { threadId: string }) => ({
    exists: i.threadId !== "thr_gone",
    closed: i.threadId === "thr_closed",
  }));
  h.callee("tasks.get", (i: { taskId: string }) => ({ task: { state: i.taskId === "tsk_x" ? "done" : "todo" } }));
  const a = await park(h, 1, { threadId: "thr_closed" });
  const b = await park(h, 2, { threadId: "thr_gone" });
  const c = await park(h, 3, { threadId: "thr_open" });
  h.callee("tasks.get", (i: { taskId: string }) => ({ task: { state: i.taskId === c.taskId ? "canceled" : "todo" } }));
  const d = await park(h, 4, { threadId: "thr_open" });
  const out = await expireStaleHolds(h.ctxFor(null, svc));
  assert.deepEqual(out, { dropped: 3 });
  assert.deepEqual(
    [a, b, c, d].map((x) => findHold(h.db, x.holdId)!.state),
    ["denied", "denied", "denied", "held"],
  );
  assert.deepEqual(
    h
      .callsTo("tasks.withdraw")
      .map((x) => x.input.note)
      .sort(),
    [NOTE_CHAT, NOTE_CHAT, NOTE_TASK].sort(),
  );
  assert.deepEqual(await expireStaleHolds(h.ctxFor(null, svc)), { dropped: 0 }, "nothing more to expire");
});

test("a chat the system may not read (a private chat) does not end its asks: only a chat that says it is gone or closed does", async () => {
  const h = unreadableChat();
  const a = await park(h, 1, { threadId: "thr_private" });
  assert.deepEqual(await expireStaleHolds(h.ctxFor(null, svc)), { dropped: 0 });
  assert.equal(findHold(h.db, a.holdId)!.state, "held");
});

function unreadableChat(): ReturnType<typeof harness> {
  const h = harness();
  // the system principal is told not_found for a private chat (or the ask fails): the hold stays
  h.callee("threads.open_state", () => {
    throw { error: { code: "validation.not_found" } };
  });
  h.callee("tasks.get", () => ({ task: { state: "todo" } }));
  return h;
}

test("a request that is put away does not run out, and has its full time again once it is brought back", async () => {
  const h = harness();
  let snoozedUntil: number | undefined = h.ctxFor(null, svc).now() + 100 * DAY;
  h.callee("threads.open_state", () => ({ exists: true, closed: false }));
  h.callee("tasks.get", () => ({ task: { state: "todo", ...(snoozedUntil === undefined ? {} : { snoozedUntil }) } }));
  const a = await park(h, 1, { threadId: "thr_1" });
  h.advance(9 * DAY);
  assert.deepEqual(await h.call("gate.expire", { holdId: a.holdId }, svc), { outcome: "away" });
  assert.deepEqual(await expireStaleHolds(h.ctxFor(null, svc)), { dropped: 0 });
  assert.equal(findHold(h.db, a.holdId)!.state, "held");
});

test("a request brought back gets its full time from that moment, not what was left of the old limit", async () => {
  const h = harness();
  const a = await park(h, 1);
  const before = findHold(h.db, a.holdId)!;
  h.advance(before.rule.afterHours * 3_600_000 - 60_000);
  const run = (until: number | null) =>
    consumers["gate.put_back"].run(h.ctxFor(null, svc), { payload: { taskId: a.taskId, until } });
  assert.deepEqual(await run(before.expiresAt + DAY), [], "putting it away does not move the limit");
  assert.equal(findHold(h.db, a.holdId)!.expiresAt, before.expiresAt);
  assert.deepEqual(await run(null), [a.holdId]);
  const after = findHold(h.db, a.holdId)!;
  assert.equal(after.expiresAt, before.expiresAt - 60_000 + before.rule.afterHours * 3_600_000);
});

test("a card set aside says so for the agent that made the call, and the call keeps waiting", async () => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { state: "todo" } }));
  const a = await park(h, 1, { threadId: "thr_1" });
  const ctx = h.ctxFor(null, svc);
  const said: [string, unknown][] = [];
  await consumers["gate.put_back"].run({ ...ctx, emit: (name: string, _s: string, p: unknown) => void said.push([name, p]) } as never, { payload: { taskId: a.taskId, until: 1, aside: true } });
  assert.deepEqual(said.map(([n, p]) => [n, (p as { holdId: string; agentId?: string }).holdId, (p as { agentId?: string }).agentId]), [["gate.set_aside", a.holdId, bot.id]]);
  assert.equal(findHold(h.db, a.holdId)!.state, "held");
});
