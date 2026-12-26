// One card, two chats: an agent asks for the same thing in two chats, and both calls are held on one task. The answer wakes one turn, so only one chat may wait for it. The other is told at once that
// nothing was done yet, and goes on. Before this the second chat took the first one's place, and the first waited for ever.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import { toolRunnerFrom } from "../../../agent/src/turn-engine/tools.ts";
import { gate, until } from "../../../agent/src/turn-engine/harness.ts";
import { LEASE_TTL_MS } from "../../../agent/src/turn-engine/index.ts";
import { consumers } from "../impl.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/index.ts";
import type { OpenSession } from "../../../agent/src/turn-engine/types.ts";

const DANA = { kind: "person" as const, id: "usr_dana" };
const CHATS = ["thr_one", "thr_two"] as const;

/** Two chats with one agent, whose calls are all held on the same card. `hold` is what a call waits for before it is held. */
function twoChats(hold: () => Promise<void>, wrap: (open: OpenSession) => OpenSession = (o) => o, from?: Parameters<typeof harness>[0], holder = "host:a") {
  const h = harness(from);
  const told: unknown[] = [];
  const p = scriptedProvider({
    script: (i) =>
      i.resumed
        ? [{ type: "text", text: "Invited." }, { type: "done" }]
        : [{ type: "tool_call", id: "call_1", name: "invite", input: { email: "ann@example.com" } }, { type: "text", text: "It waits." }, { type: "done" }],
  });
  const open: OpenSession = async (spec) => {
    const s = await p.openSession(spec);
    const send = s.sendToolResult.bind(s);
    s.sendToolResult = (id, r) => {
      told.push(r);
      return send(id, r);
    };
    return s;
  };
  const e = h.runtime({
    openSession: wrap(open),
    holder,
    callTool: toolRunnerFrom(async () => {
      await hold();
      return { kind: "held", result: { ok: false, content: {} }, taskId: "tsk_ann" };
    }),
    schedule: () => () => {},
  });
  for (const id of CHATS) e.openThread({ id, kind: "chat", starter: "usr_dana", agents: [{ id: "agt_dex", mode: "lead" }] });
  const say = (id: string): unknown => e.receive({ threadId: id, author: DANA, body: "invite ann" });
  return { h, e, p, told, say };
}
const states = (e: TurnEngine, id: string): string[] => e.turns(id).map((t) => t.state);
const waitsIn = (h: ReturnType<typeof harness>): unknown[] => h.rows("SELECT thread_id FROM engine_waits").map((r) => (r as { thread_id: string }).thread_id);

test("the second chat is told that it is asked already and goes on, and the answer wakes the first", async () => {
  const { h, e, told, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(e, "thr_one")[0] === "waiting");
  say("thr_two");
  await e.idle("thr_two");
  assert.deepEqual(states(e, "thr_two"), ["completed"], "it does not wait");
  assert.deepEqual(waitsIn(h), ["thr_one"], "the first chat keeps its place");
  assert.equal(told.length, 1);
  assert.match(JSON.stringify(told[0]), /"ok":false.*asked_elsewhere.*Nothing was done yet/);
  assert.doesNotMatch(JSON.stringify(told[0]), /thr_one|usr_dana/, "it does not hear which chat or who");

  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await e.idle("thr_one");
  assert.deepEqual(states(e, "thr_one"), ["completed", "completed"]);
  assert.deepEqual(states(e, "thr_two"), ["completed"]);
  assert.deepEqual(waitsIn(h), []);
});

test("both chats ask in the same moment: one waits, one goes on, and the answer reaches the one that waits", async () => {
  const both = gate();
  let calls = 0;
  const { h, e, say } = twoChats(async () => {
    if (++calls === 2) both.open();
    await both.wait;
  });
  say("thr_one");
  say("thr_two");
  await until(() => CHATS.every((c) => ["waiting", "completed"].includes(states(e, c)[0] ?? "")));
  assert.deepEqual(CHATS.map((c) => states(e, c)[0]).sort(), ["completed", "waiting"]);
  const [waits] = waitsIn(h) as string[];
  assert.equal(states(e, waits!)[0], "waiting", "the place belongs to the chat that waits");
  assert.notEqual(e.resume("tsk_ann", { approved: false }), null);
  await e.idle(waits!);
  assert.deepEqual(states(e, waits!), ["completed", "completed"], "a no wakes it as well");
  assert.deepEqual(waitsIn(h), []);
});

test("the second chat asks while the first one's session still closes and is answered already: the first goes on once, with its answer", async () => {
  const slow = gate(),
    closing = gate();
  let first = true;
  const { h, e, p, say } = twoChats(
    async () => {},
    (open) => async (spec) => {
      const s = await open(spec);
      if (!first) return s;
      first = false;
      const close = s.close.bind(s);
      s.close = async () => {
        closing.open();
        await slow.wait;
        return close();
      };
      return s;
    },
  );
  say("thr_one");
  await closing.wait;
  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: { data: "invited" } } }), null);
  say("thr_two");
  await e.idle("thr_two");
  assert.deepEqual(states(e, "thr_two"), ["completed"]);
  slow.open();
  await e.idle("thr_one");
  assert.deepEqual(states(e, "thr_one"), ["completed", "completed"]);
  const resumed = p.sessions.flatMap((s) => s.inputs).filter((i) => i.resumed);
  assert.deepEqual(resumed.map((i) => i.resumed?.result), [{ ok: true, content: { data: "invited" } }]);
  assert.deepEqual(waitsIn(h), []);
});

test("one chat asks twice: the first request keeps its place, and no turn is left waiting after the answer", async () => {
  const { h, e, told, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(e, "thr_one")[0] === "waiting");
  say("thr_one");
  await until(() => states(e, "thr_one")[1] === "completed");
  assert.match(JSON.stringify(told), /asked_elsewhere/);
  assert.equal(states(e, "thr_one")[0], "waiting");
  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await e.idle("thr_one");
  assert.deepEqual(states(e, "thr_one"), ["completed", "completed", "completed"]);
  assert.deepEqual(waitsIn(h), []);
});

test("an answer in the very moment the card is there: the request goes on once, and no second wait is written over it", async () => {
  const { h, e, p, say } = twoChats(async () => {});
  say("thr_one");
  for (let i = 0; i < 100_000 && waitsIn(h).length === 0; i++) await (i % 50 === 49 ? new Promise((r) => setImmediate(r)) : Promise.resolve());
  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await e.idle("thr_one");
  assert.deepEqual(states(e, "thr_one"), ["completed", "completed"]);
  assert.equal(p.sessions.flatMap((s) => s.inputs).filter((i) => i.resumed).length, 1);
  assert.deepEqual(waitsIn(h), []);
});

test("the first chat is stopped while its card is open: its place is free, so the second can ask again and gets the answer", async () => {
  const { h, e, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(e, "thr_one")[0] === "waiting");
  say("thr_two");
  await e.idle("thr_two");
  await e.stop("thr_one", { clearQueue: true });
  assert.deepEqual(states(e, "thr_one"), ["cancelled"]);
  assert.deepEqual(waitsIn(h), []);
  say("thr_two");
  await until(() => states(e, "thr_two")[1] === "waiting");
  assert.deepEqual(waitsIn(h), ["thr_two"]);
  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await e.idle("thr_two");
  assert.deepEqual(states(e, "thr_two"), ["completed", "completed", "completed"]);
  assert.deepEqual(states(e, "thr_one"), ["cancelled"], "the stopped chat is not woken");
  assert.deepEqual(waitsIn(h), []);
});

test("Stop is pressed just after the yes, before the first chat went on: it stays stopped and holds no place", async () => {
  const { h, e, p, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(e, "thr_one")[0] === "waiting");
  assert.notEqual(e.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await e.stop("thr_one", { clearQueue: true });
  await e.idle("thr_one");
  assert.deepEqual(waitsIn(h), []);
  assert.equal(p.sessions.flatMap((s) => s.inputs).filter((i) => i.resumed).length, 0);
  say("thr_two");
  await until(() => states(e, "thr_two")[0] === "waiting");
  assert.deepEqual(waitsIn(h), ["thr_two"]);
});

test("the first chat is erased for good while its card is open: the second can ask again", async () => {
  const { h, e, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(e, "thr_one")[0] === "waiting");
  await consumers["engine.thread_erased"].run({ db: h.raw } as never, { payload: { threadId: "thr_one" } });
  assert.deepEqual(waitsIn(h), []);
  say("thr_two");
  await until(() => states(e, "thr_two")[0] === "waiting");
  assert.deepEqual(waitsIn(h), ["thr_two"]);
});

test("the server restarts after the second chat was told: the first still waits, the second is still told, and the answer wakes the first once", async () => {
  const { h: a, e: ea, say } = twoChats(async () => {});
  say("thr_one");
  await until(() => states(ea, "thr_one")[0] === "waiting");
  say("thr_two");
  await ea.idle("thr_two");

  const { h: b, e: eb, p, told, say: sayB } = twoChats(async () => {}, undefined, { raw: a.raw, clock: a.clock }, "host:b");
  a.advance(LEASE_TTL_MS + 1000);
  for (const c of CHATS) eb.recover(c);
  for (const c of CHATS) await eb.idle(c);
  assert.equal(p.sessions.length, 0, "nothing runs again by itself");
  assert.deepEqual(eb.waiting("thr_one").map((w) => w.taskId), ["tsk_ann"]);
  sayB("thr_two");
  await eb.idle("thr_two");
  assert.match(JSON.stringify(told), /asked_elsewhere/);
  assert.deepEqual(waitsIn(b), ["thr_one"]);
  assert.notEqual(eb.resume("tsk_ann", { approved: true, result: { ok: true, content: {} } }), null);
  await eb.idle("thr_one");
  assert.equal(p.sessions.flatMap((s) => s.inputs).filter((i) => i.resumed).length, 1);
  assert.equal(states(eb, "thr_one").at(-1), "completed");
  assert.deepEqual(waitsIn(b), []);
});
