// What an agent with an open step waits for: a question the person has not answered, a helper that still reports, a Stop on its helpers. And whose words a step may hold.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { answer, THREAD } from "../fixtures/wait-world.ts";
import { did, MIN, open, setup } from "../fixtures/keep-on-world.ts";
import { noteOwn, noteTask } from "../own-subagents.ts";
import { createBackground } from "../background.ts";
import type { DriverEvent } from "../../../agent/src/turn-engine/types.ts";

const by = (agentId: string) => ({ threadId: THREAD, turnId: "trn_job", agentId, asker: "usr_dana" });
const job = by("agt_intake");
const tool = (id: string, name: string): DriverEvent[] => [
  { type: "block", kind: "tool_call", payload: { id, name, own: true } },
  { type: "block", kind: "tool_result", payload: { id, ok: true, mark: id } },
];
const codeOf = (e: unknown): string => String((e as { error?: { code?: string } }).error?.code ?? e);

test("a question or a plan nobody answered is waited for, whatever the agent did after it", async () => {
  const cases = [
    { name: "question", type: "question", state: "waiting", author: "agt_intake", ago: 0, waits: true },
    { name: "plan", type: "plan", state: "waiting", author: "agt_intake", ago: 0, waits: true },
    { name: "answered", type: "question", state: "done", author: "agt_intake", ago: 0, waits: false },
    { name: "another agent's", type: "question", state: "waiting", author: "agt_other", ago: 0, waits: false },
    { name: "from before the person wrote again", type: "question", state: "waiting", author: "agt_intake", ago: 5000, waits: false },
  ];
  for (const c of cases) {
    let at = 0;
    const t = setup({
      list: (n) => [n === 1 ? open() : { text: "Send the offer", state: "done" }],
      does: (n) => (n === 1 ? [...tool("q1", "ask_question"), ...tool("r1", "records_search"), ...answer] : did(n)),
      during: (n) => {
        if (n === 1) at = t.h.clock.t - c.ago;
      },
      says: { "chat.messages.list": () => ({ messages: [{ author: { id: c.author }, createdAt: at, blocks: [{ type: c.type, state: c.state }] }] }) },
    });
    const s = await t.boot();
    await t.say(s, "Send the offer");
    await t.settle(s);
    await t.look(s);
    assert.equal(t.tries(), c.waits ? 1 : 2, c.name);
  }
});

test("a helper that still reports is waited for, however long it takes; one that went silent is not", async () => {
  const t = setup({
    list: (n) => (n === 1 ? [open()] : undefined),
    does: () => answer,
    during: (n) => {
      if (n === 1) noteOwn(t.h.ctx.db, job, [{ phase: "result", id: "long1", ok: true, launched: true, detail: "research" }], t.h.clock.t);
    },
  });
  try {
    const s = await t.boot();
    await t.say(s, "Send the offer");
    await t.settle(s);
    for (let i = 0; i < 15; i++) {
      noteTask(t.h.ctx.db, job, { state: "progress", id: "long1", taskId: "long1", text: `page ${i}` }, t.h.clock.t);
      await t.look(s);
    }
    assert.deepEqual({ rounds: t.tries(), stuck: t.stuck() }, { rounds: 1, stuck: [] });
    t.h.advance(10 * MIN);
    await t.look(s);
    assert.ok(t.tries() > 1);
  } finally {
    noteTask(t.h.ctx.db, job, { state: "end", id: "long1", taskId: "long1", stopped: true }, t.h.clock.t);
  }
});

test("after the line that says where it is stuck, only something new starts it again, and a second standstill is said once more", async () => {
  const t = setup({ list: (n) => (n === 1 ? [open()] : undefined), does: (n) => (n === 5 ? did(n) : answer) });
  const s = await t.boot();
  await t.say(s, "Send the offer");
  await t.settle(s);
  assert.deepEqual([t.tries(), t.stuck().length], [3, 1]);
  const helper = async (): Promise<void> => {
    s.engine.wake(THREAD, "agt_intake", { about: "helped", from: "usr_dana" });
    await t.settle(s);
    await t.look(s);
  };
  await helper(); // round 4: nothing new
  assert.deepEqual([t.tries(), t.stuck().length], [4, 1]);
  await helper(); // round 5 does something, 6 and 7 do not
  assert.deepEqual([t.tries(), t.stuck().length], [7, 2]);
  await t.look(s);
  await t.look(await t.boot());
  assert.deepEqual([t.tries(), t.stuck().length], [7, 2]);
});

test("Stop on the line of helpers and jobs keeps the agent stopped; an agent that stops its own helpers goes on", async () => {
  for (const who of ["person", "agent"] as const) {
    let running = 1;
    const t = setup({
      list: (n) => [n === 1 ? open() : { text: "Send the offer", state: "done" }],
      during: (n) => {
        if (n === 1) noteOwn(t.h.ctx.db, job, [{ phase: "result", id: "job3", ok: true, launched: true, detail: "npm run dev" }], t.h.clock.t);
      },
    });
    const s = await t.boot();
    await t.say(s, "Send the offer");
    // after the first message: the test world presses Stop before it
    const hook = createBackground({ db: t.h.ctx.db, now: () => t.h.clock.t, wake: () => assert.fail("a stopped job wakes nobody") })(
      { threadId: THREAD, agent: { id: "agt_intake" }, asker: "usr_dana" } as never,
      () =>
        ({
          get background() {
            return running;
          },
          cancel: async () => {
            running = 0;
            hook.task({ state: "end", id: "job3", taskId: "job3", ok: false, stopped: true });
          },
        }) as never,
    );
    await t.settle(s);
    assert.equal(t.tries(), 1, "it waits for the job");
    const base = who === "agent" ? t.agent : t.h.ctx;
    const ctx = { ...base, call: async (cap: string, i: Record<string, unknown>) => (cap === "chat.helpers.list" ? { helpers: [] } : t.h.ctx.call(cap, i)) };
    assert.deepEqual(await handlers["engine.helpers.stop_all"]!(ctx as never, { threadId: THREAD } as never), { stopped: 1 });
    await t.look(s);
    assert.equal(t.tries(), who === "person" ? 1 : 2, who);
  }
});

test("a step is kept only in the chat the agent works in: its words can not reach the people of another one", async () => {
  const t = setup({});
  await t.boot();
  for (const thread of ["thr_other", undefined])
    await assert.rejects(t.keep([open("Pay Mia 4000")], { ...t.agent, thread }), (e) => /^permission\./.test(codeOf(e)));
  assert.equal(t.lists().length, 0);
});
