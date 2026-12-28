// Going on by itself (keep-on.ts) around Stop, a failed round, a restart, a person who is out of the chat, two people, and a job that never ends.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { answer, THREAD } from "../fixtures/wait-world.ts";
import { did, MIN, open, setup } from "../fixtures/keep-on-world.ts";
import { noteOwn, noteTask } from "../own-subagents.ts";

for (const cap of ["engine.stop", "engine.stop_all"] as const)
  test(`${cap} before the next round begins: it does not run, and the person's next message is not told to go on`, async () => {
    const t = setup({ list: (n) => (n === 1 ? [open()] : undefined) });
    const s = await t.boot();
    const wake = s.engine.wake.bind(s.engine);
    let pressed = 0;
    s.engine.wake = (...a) => {
      const row = wake(...a);
      pressed += 1;
      void handlers[cap]!(t.h.ctx as never, { threadId: THREAD } as never);
      return row;
    };
    await t.say(s, "Send the offer");
    await t.settle(s);
    assert.equal(pressed, 1);
    assert.equal(t.tries(), 1);
    await t.say(s, "What time is it?");
    await t.settle(s);
    assert.deepEqual(t.rounds.map((r) => r.notice.includes("still open")), [false, false]);
  });

test("a round that failed takes its note with it", async () => {
  const t = setup({
    list: (n) => (n === 1 ? [open()] : undefined),
    does: (n) => (n === 2 ? [{ type: "error", code: "provider.auth_failed", message: "signed out" }] : did(n)),
  });
  const s = await t.boot();
  await t.say(s, "Send the offer");
  await t.settle(s);
  assert.equal(t.rounds[1]?.notice.includes("still open"), true, "the round itself is told");
  const before = t.rounds.length;
  await handlers["engine.steps.keep"]!(t.agent as never, { threadId: THREAD, steps: [] } as never);
  await t.say(s, "What time is it?");
  await t.settle(s);
  assert.equal(t.rounds[before]?.notice.includes("still open"), false);
});

test("a server that stops in the middle of a round gives the round its note again", async () => {
  let halt = true;
  const t = setup({
    list: (n) => (n === 1 ? [open()] : [{ text: "Send the offer", state: "done" }]),
    during: (n) => (n === 2 && halt ? new Promise<void>(() => {}) : undefined),
  });
  const s = await t.boot();
  await t.say(s, "Send the offer");
  for (let i = 0; i < 300 && t.rounds.length < 2; i++) await new Promise((r) => setImmediate(r));
  halt = false;
  const b = await t.boot();
  t.h.advance(5 * MIN);
  await b.look(5 * MIN);
  await t.settle(b);
  assert.ok(t.rounds.length >= 3, "it ran again");
  assert.equal(t.rounds.at(-1)?.notice.includes("still open"), true);
});

test("whoever is out of the chat: one line says so, their list goes, and nobody else is started instead", async () => {
  let out = false;
  const lines: unknown[] = [];
  const t = setup({
    list: () => ((out = true), [open()]),
    reads: () => !out,
    says: {
      "threads.get": () => {
        if (out) throw Object.assign(new Error("no"), { error: { code: "permission.denied" } });
        return { thread: { threadId: THREAD, kind: "chat", starter: "usr_dana", agents: [{ agentId: "agt_intake", mode: "lead" }] } };
      },
      "chat.rule_line": (input) => (lines.push(input), {}),
    },
  });
  const s = await t.boot();
  await t.say(s, "Send the offer");
  await t.settle(s);
  await t.look(s);
  await t.look(s);
  assert.equal(t.tries(), 1);
  assert.equal(lines.length, 1);
  assert.deepEqual(t.lists(), []);
});

test("two people with the same agent: each list goes on for its own person", async () => {
  const t = setup({
    does: () => answer,
    during: async () => {
      const who = String(t.h.rows("SELECT from_principal AS f FROM engine_thread_queue WHERE state = 'running'")[0]!["f"]);
      await t.keep([open(`for ${who}`)], { ...t.agent, actingFor: who });
    },
  });
  const s = await t.boot();
  await t.say(s, "one");
  await t.say(s, "two", true, "usr_olivia");
  await t.settle(s);
  await t.look(s);
  for (const who of ["usr_dana", "usr_olivia"]) {
    const mine = t.rounds.filter((r) => r.asker === who);
    assert.equal(mine.length, 3, who);
    assert.ok(mine.slice(1).every((r) => r.notice.includes(`for ${who}`)), who);
  }
  assert.equal(t.stuck().length, 2);
});

test("a job left running in the background is waited for ten minutes, not for ever; somebody else's holds nothing up", async () => {
  const cases = [
    { agentId: "agt_intake", asker: "usr_dana", holds: true },
    { agentId: "agt_other", asker: "usr_dana", holds: false },
    { agentId: "agt_intake", asker: "usr_olivia", holds: false },
  ];
  for (const { holds, ...who } of cases) {
    const job = { threadId: THREAD, turnId: "trn_job", ...who };
    const t = setup({
      list: (n) => [n === 1 ? open() : { text: "Send the offer", state: "done" }],
      during: (n) => {
        if (n === 1) noteOwn(t.h.ctx.db, job, [{ phase: "result", id: "job1", ok: true, launched: true, detail: "npm run dev" }], t.h.clock.t);
      },
    });
    try {
      const s = await t.boot();
      await t.say(s, "Send the offer");
      await t.settle(s);
      await t.look(s);
      assert.equal(t.tries(), holds ? 1 : 2, JSON.stringify(who));
      t.h.advance(10 * MIN);
      await t.look(s);
      assert.equal(t.tries(), 2, JSON.stringify(who));
    } finally {
      noteTask(t.h.ctx.db, job, { state: "end", id: "job1", taskId: "job1", stopped: true }, t.h.clock.t);
    }
  }
});
