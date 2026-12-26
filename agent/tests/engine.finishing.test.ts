// The end of a checked answer (turn-engine/finish.ts): on every key port the session says "finishing" once and answers a message given there in the same send, and the turn engine saves the answer that was written again.
import test from "node:test";
import assert from "node:assert/strict";
import { createLoopSession } from "../src/engine/loop.ts";
import { createKeyPort } from "../src/engine/ports/key.ts";
import { keyWire } from "../src/engine/testing/fake-model.ts";
import { anthropic } from "../src/drivers/api/anthropic.ts";
import { google } from "../src/drivers/api/google.ts";
import { openai } from "../src/drivers/api/openai.ts";
import { authorize, ctx, fakeClock, fakeFetch, msg, spec, turnInput, MODELS } from "../src/drivers/api/testing.ts";
import { createTurnEngine } from "../src/turn-engine/engine.ts";
import { createFinish, isCheckNote } from "../src/turn-engine/finish.ts";
import type { CheckDone, DoneCheck } from "../src/turn-engine/finish.ts";
import { scriptedProvider } from "../src/turn-engine/scripted-session.ts";
import type { ScriptedOptions } from "../src/turn-engine/scripted-session.ts";
import { until } from "../src/turn-engine/harness.ts";
import type { DriverEvent, StoredMessage } from "../src/turn-engine/types.ts";

const PORTS = [
  { wire: "anthropic", adapter: anthropic, model: MODELS.anthropic },
  { wire: "openai", adapter: openai, model: MODELS.openai },
  { wire: "google", adapter: google, model: MODELS.google },
] as const;
const FIRST = { text: ["I made it."], inputTokens: 10, outputTokens: 2 };
const AGAIN = { text: ["It is not made."], inputTokens: 12, outputTokens: 3 };
const ASK = msg(1, "dana", "Make the project Harbor.");

for (const p of PORTS)
  test(`${p.wire}: a checked send says finishing once, and a note given there is answered in the same send`, async () => {
    const run = async (checked: boolean, note: boolean): Promise<{ kinds: string[]; requests: number; last: string }> => {
      const f = fakeFetch((_r, n) => keyWire(p.wire, n === 0 ? FIRST : AGAIN));
      const clock = fakeClock();
      const port = createKeyPort({ adapter: p.adapter, account: { ref: "#Key" }, base: p.adapter.defaultBase, fetch: f.fetch, authorize, clock });
      const s = createLoopSession(port, { context: () => ctx(), now: () => clock.now() }, spec(p.model));
      const kinds: string[] = [];
      for await (const e of s.send({ ...turnInput(p.model, [ASK]), ...(checked ? { checked: true } : {}) })) {
        if (e.type === "text" || e.type === "finishing" || e.type === "done") kinds.push(e.type);
        if (e.type === "finishing" && note) s.inject({ ...msg(0, "x", "NOTE FROM VYRE"), id: "check:t", author: { kind: "agent", id: "Vyre" } });
      }
      return { kinds, requests: f.requests.length, last: JSON.stringify(f.requests.at(-1)?.body) };
    };
    const back = await run(true, true);
    assert.deepEqual(back.kinds, ["text", "finishing", "text", "done"]);
    assert.equal(back.requests, 2);
    assert.match(back.last, /NOTE FROM VYRE/);
    assert.deepEqual((await run(true, false)).kinds, ["text", "finishing", "done"]);
    assert.deepEqual((await run(false, false)).kinds, ["text", "done"], "a send that did not ask never hears it");
  });

const T = "thr_1";
const A = "agt_a";
const NOTE = "Look again.";
function world(o: { script?: readonly DriverEvent[]; onFinish?: (m: StoredMessage) => readonly DriverEvent[]; check?: CheckDone; beforeEvent?: ScriptedOptions["beforeEvent"] }) {
  const asked: DoneCheck[] = [];
  const p = scriptedProvider({
    script: o.script ?? [{ type: "text", text: "I made it." }, { type: "done" }],
    onFinish: o.onFinish ?? (() => [{ type: "text", text: "It is not made." }, { type: "done" }]),
    ...(o.beforeEvent ? { beforeEvent: o.beforeEvent } : {}),
  });
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    schedule: () => () => {},
    checkDone: async (q) => {
      asked.push(q);
      return o.check ? o.check(q) : q.last ? null : NOTE;
    },
  });
  engine.openThread({ id: T, kind: "chat", starter: "usr_dana", agents: [{ id: A, mode: "lead" }] });
  const ask = (author = "usr_dana"): void => void engine.receive({ threadId: T, author: { kind: "person", id: author }, body: "Make it" });
  const answers = (): string[] => engine.messages(T).filter((m) => m.author.kind === "agent").map((m) => m.body);
  return { p, engine, asked, ask, answers };
}

test("the answer written again is the one that is saved; it is asked once more only to look, never to send back", async () => {
  const w = world({ check: async () => NOTE });
  w.ask();
  await w.engine.idle(T);
  assert.deepEqual(w.answers(), ["It is not made."]);
  assert.deepEqual(w.asked.map((q) => [q.reply, q.last, q.asker]), [["I made it.", false, "usr_dana"], ["It is not made.", true, "usr_dana"]]);
  assert.equal(w.p.sessions[0]!.injected.length, 1);
});

test("the note is Vyre's: never a person's, not in the chat, and an agent can not pass for it", async () => {
  const w = world({});
  w.ask();
  await w.engine.idle(T);
  const note = w.p.sessions[0]!.injected[0]!;
  assert.equal(note.author.kind, "agent");
  assert.ok(isCheckNote(note));
  assert.ok(!isCheckNote({ ...note, author: { kind: "person", id: "Vyre" } }));
  assert.ok(!isCheckNote({ ...note, id: "msg_1" }));
  assert.ok(!w.engine.messages(T).some((m) => m.body.includes(NOTE)));
  assert.equal(w.engine.turns(T).length, 1, "and it starts no turn");
});

test("an answer that fits goes out as it is, and so does one whose check fails", async () => {
  for (const check of [async () => null, async () => Promise.reject(new Error("no list"))]) {
    const w = world({ check });
    w.ask();
    await w.engine.idle(T);
    assert.deepEqual(w.answers(), ["I made it."]);
    assert.equal(w.engine.turns(T)[0]?.state, "completed");
  }
});

test("nothing written again: the first answer goes out, also when the engine breaks off before it writes", async () => {
  for (const more of [[{ type: "done" }], [{ type: "error", code: "provider.unavailable", message: "gone" }]] as DriverEvent[][]) {
    const w = world({ onFinish: () => more });
    w.ask();
    await w.engine.idle(T);
    assert.deepEqual(w.answers(), ["I made it."], more[0]!.type);
    assert.equal(w.engine.turns(T)[0]?.state, "completed", more[0]!.type);
    assert.deepEqual(w.asked.map((q) => q.last), [false, true], "the person still gets the line under it");
  }
});

test("a Stop while it is checked stops the turn, and no note is left for the next one", async () => {
  let open = (): void => {};
  const held = new Promise<void>((r) => (open = r));
  const w = world({
    check: async (q) => {
      if (q.last) return null;
      await held;
      return NOTE;
    },
  });
  w.ask();
  await until(() => w.asked.length === 1);
  const stopped = w.engine.stop(T, A);
  open();
  await stopped;
  await w.engine.idle(T);
  assert.equal(w.engine.turns(T)[0]?.state, "cancelled");
  assert.equal(w.p.sessions[0]!.injected.length, 0);
});

test("a turn that is for no person is not checked", async () => {
  const end = createFinish(async () => NOTE, { threadId: T, turnId: "t", agentId: A, asker: "" }, () => "");
  assert.equal(end.on, false);
  assert.equal(await end.first("I made it."), null);
});
