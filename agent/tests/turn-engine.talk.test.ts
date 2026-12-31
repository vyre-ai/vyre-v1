// A new talk in a chat (#adk4agpw): the agent reads only what was said from the talk's first message on, and an answer that belongs to an older talk is still read with that older talk.
// Where a talk starts is the host's to say (talkOf); this file has it as a list of first messages.
import test from "node:test";
import assert from "node:assert/strict";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../src/turn-engine/index.ts";
import type { DriverEvent, OpenThread, TurnInput } from "../src/turn-engine/index.ts";
import { gate, until } from "../src/turn-engine/harness.ts";

const dana = { kind: "person" as const, id: "dana" };
const thread: OpenThread = { id: "T", kind: "chat", starter: "dana", agents: [{ id: "ada", mode: "lead" }] };
const bodies = (i: TurnInput | undefined): string[] => (i?.history ?? []).map((m) => m.body);

function world(script: (i: TurnInput) => DriverEvent[], beforeEvent?: () => Promise<void>, card = () => "tsk_1") {
  const p = scriptedProvider({ script, ...(beforeEvent ? { beforeEvent } : {}) });
  /** The first message of every talk after the first, oldest first. */
  const starts: string[] = [];
  const asked: Array<string | undefined> = [];
  let down = false;
  const engine = createTurnEngine({
    holder: "host:s",
    openSession: p.openSession,
    callTool: toolRunnerFrom(async () => ({
      kind: "held",
      result: { ok: false, content: { held: true } },
      taskId: card(),
      runId: "run_1",
    })),
    talkOf: async ({ messageId }) => {
      asked.push(messageId);
      await Promise.resolve(); // the test marks a new talk right after receive()
      if (down) throw new Error("the chat could not be read");
      const seq = (id: string): number => engine.messages("T").find((m) => m.id === id)?.threadSeq ?? 0;
      const at = messageId === undefined ? Infinity : seq(messageId);
      const first = starts.filter((s) => seq(s) <= at).at(-1);
      const next = starts.find((s) => seq(s) > at);
      return { ...(first ? { first } : {}), ...(next ? { until: next } : {}) };
    },
  });
  engine.openThread(thread);
  const say = (body: string, fresh = false): void => {
    const { messageId } = engine.receive({ threadId: "T", author: dana, body });
    if (fresh) starts.push(messageId);
  };
  return { p, engine, starts, asked, say, breakIt: () => (down = true) };
}
const answer = (i: TurnInput): DriverEvent[] => [{ type: "text", text: `re ${i.trigger?.body}` }, { type: "done" }];

test("the agent reads from the talk's first message on, and the next turn of the talk goes on in it", async () => {
  const w = world(answer);
  w.say("the lease of Pat");
  await w.engine.idle("T");
  w.say("a birthday card", true);
  await w.engine.idle("T");
  w.say("in blue");
  await w.engine.idle("T");
  const inputs = w.p.sessions.map((s) => s.inputs[0]);
  assert.deepEqual(bodies(inputs[1]), ["a birthday card"]);
  assert.deepEqual(bodies(inputs[2]), ["a birthday card", "re a birthday card", "in blue"]);
  assert.equal(inputs[0]?.fromSeq, undefined, "a chat with no line is read whole");
  assert.equal(inputs[1]?.fromSeq, 3);
  assert.deepEqual(
    w.p.specs.map((s) => s.talkFrom),
    ["", w.starts[0], w.starts[0]],
    "the session is told which talk it opens for",
  );
});

test("a card of an older talk, answered later, goes on with the older talk and nothing of the new one", async () => {
  const w = world((i) =>
    i.resumed || i.trigger?.body !== "send it"
      ? answer(i)
      : [{ type: "tool_call", id: "c1", name: "mail_send", input: {} }, { type: "done" }],
  );
  w.say("the mail to Pat");
  await w.engine.idle("T");
  w.say("send it");
  await w.engine.idle("T");
  w.say("a birthday card", true);
  await w.engine.idle("T");
  assert.notEqual(w.engine.resume("tsk_1", { approved: true }), null);
  await w.engine.idle("T");
  const woken = w.p.sessions.at(-1)?.inputs[0];
  assert.equal(woken?.resumed?.approved, true);
  assert.deepEqual(bodies(woken), ["the mail to Pat", "re the mail to Pat", "send it"]);
  assert.equal(w.p.specs.at(-1)?.talkFrom, "");
});

test("card after card, every yes goes on in the talk the work began in", async () => {
  let cards = 0;
  const w = world((i) =>
    (i.resumed || i.trigger?.body === "send all three") && cards < 3
      ? [{ type: "tool_call", id: `c${++cards}`, name: "mail_send", input: {} }, { type: "done" }]
      : answer(i),
    undefined,
    () => `tsk_${cards}`,
  );
  w.say("the mails to Pat");
  await w.engine.idle("T");
  w.say("send all three");
  await w.engine.idle("T");
  w.say("a birthday card", true);
  await w.engine.idle("T");
  for (const card of ["tsk_1", "tsk_2", "tsk_3"]) {
    assert.notEqual(w.engine.resume(card, { approved: true }), null);
    await w.engine.idle("T");
    assert.equal(w.p.specs.at(-1)?.talkFrom, "", `after ${card}`);
    const read = bodies(w.p.sessions.at(-1)?.inputs[0]);
    assert.ok(read.includes("the mails to Pat") && !read.includes("a birthday card"), `after ${card}: ${read.join(" | ")}`);
  }
});

test("work stopped in an older talk is not brought up in a new one, and still is in its own", async () => {
  for (const fresh of [true, false]) {
    const g = gate();
    let first = true;
    const w = world(answer, async () => {
      if (first) await g.wait;
    });
    w.say("count all files");
    await until(() => w.engine.turns("T")[0]?.state === "running" && w.p.sessions.length === 1);
    w.engine.stop("T");
    first = false;
    g.open();
    await w.engine.idle("T");
    w.say("a birthday card", fresh);
    await w.engine.idle("T");
    const input = w.p.sessions.at(-1)?.inputs[0];
    assert.equal((input?.notice ?? "").includes("count all files"), !fresh);
    assert.equal(bodies(input).includes("count all files"), !fresh);
  }
});

test("a chat that cannot be read never holds the turn up, and cuts nothing", async () => {
  const w = world(answer);
  w.say("the lease of Pat");
  await w.engine.idle("T");
  w.breakIt();
  w.say("and the rent?");
  await w.engine.idle("T");
  assert.equal(w.engine.turns("T")[1]?.state, "completed");
  assert.deepEqual(bodies(w.p.sessions[1]?.inputs[0]), ["the lease of Pat", "re the lease of Pat", "and the rent?"]);
  assert.equal(w.p.specs[1]?.talkFrom, undefined, "a talk that is not known resets nothing");
});

const oneCard = (i: TurnInput): DriverEvent[] =>
  i.resumed
    ? [{ type: "text", text: "sent both" }, { type: "done" }]
    : i.trigger?.body === "send both"
      ? [{ type: "tool_call", id: "c1", name: "mail_send", input: {} }, { type: "done" }]
      : answer(i);

test("what a late yes brings is read in the talk its work began in, and not in the new one", async () => {
  const w = world(oneCard);
  w.say("send both");
  await w.engine.idle("T");
  w.say("a birthday card", true);
  await w.engine.idle("T");
  assert.notEqual(w.engine.resume("tsk_1", { approved: true }), null);
  await w.engine.idle("T");
  assert.equal(w.engine.messages("T").at(-1)?.body, "sent both", "the answer itself is there");
  w.say("make it blue");
  await w.engine.idle("T");
  assert.deepEqual(bodies(w.p.sessions.at(-1)?.inputs[0]), ["a birthday card", "re a birthday card", "make it blue"]);
});

test("a further yes in the older talk reads what the first late yes brought", async () => {
  let cards = 0;
  const w = world(
    (i) => {
      const card = (): DriverEvent[] => [{ type: "tool_call", id: `c${++cards}`, name: "mail_send", input: {} }, { type: "done" }];
      if (i.resumed) return [{ type: "text", text: `sent ${i.resumed.taskId}` }, { type: "done" }];
      return i.trigger?.body.startsWith("send") ? card() : answer(i);
    },
    undefined,
    () => `tsk_${cards}`,
  );
  for (const body of ["send one", "send two"]) {
    w.say(body);
    await w.engine.idle("T");
  }
  w.say("a birthday card", true);
  await w.engine.idle("T");
  for (const card of ["tsk_1", "tsk_2"]) {
    assert.notEqual(w.engine.resume(card, { approved: true }), null);
    await w.engine.idle("T");
  }
  assert.deepEqual(bodies(w.p.sessions.at(-1)?.inputs[0]), ["send one", "send two", "sent tsk_1"]);
});

test("an agent called by a late answer goes on in the older talk as well, and so does what it says", async () => {
  const w = world((i) =>
    i.agent.id === "bo"
      ? [{ type: "text", text: "checked" }, { type: "done" }]
      : i.resumed
        ? [{ type: "text", text: "sent both, @bo please check" }, { type: "done", mentions: [{ kind: "agent", id: "bo" }] }]
        : oneCard(i),
  );
  w.engine.engage("T", { id: "bo", mode: "listen" });
  w.say("send both");
  await w.engine.idle("T");
  w.say("a birthday card", true);
  await w.engine.idle("T");
  assert.notEqual(w.engine.resume("tsk_1", { approved: true }), null);
  await w.engine.idle("T");
  assert.deepEqual(
    w.p.specs.slice(-2).map((s) => [s.agent.id, s.talkFrom]),
    [["bo", ""], ["ada", ""]],
    "bo is called, and ada hears what bo found",
  );
  assert.deepEqual(bodies(w.p.sessions.at(-2)?.inputs[0]), ["send both", "sent both, @bo please check"]);
  assert.deepEqual(bodies(w.p.sessions.at(-1)?.inputs[0]), ["send both", "sent both, @bo please check", "checked"]);
  w.say("make it blue");
  await w.engine.idle("T");
  assert.deepEqual(bodies(w.p.sessions.at(-1)?.inputs[0]), ["a birthday card", "re a birthday card", "make it blue"]);
});
