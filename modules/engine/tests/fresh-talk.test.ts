// A new talk in a chat (#adk4agpw), the host's part: nothing that remembers the older talk goes on into the new one. Not the program's own session, not Vyre's summary of a long chat, not the pages about it.
import test from "node:test";
import assert from "node:assert/strict";
import { createCompactor } from "../compact.ts";
import { lastCompaction, resumeId, saveCompaction, saveResumeId } from "../cli-sessions.ts";
import { createContextBuilder } from "../context.ts";
import { heldTalk, talkReader, withFreshTalk } from "../fresh-talk.ts";
import { mintEngineId, sqlMessages, sqlQueue, sqlWaits } from "../projections.ts";
import { createTurnEngine, scriptedProvider, toolRunnerFrom } from "../../../agent/src/turn-engine/index.ts";
import { harness, NOW } from "../fixtures/harness.ts";
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineSession, SessionSpec, StoredMessage, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const T = "thr_1";
const A = "agt_ada";
const key = { threadId: T, agentId: A, driver: "claude_code" };
const spec = (talkFrom?: string, over: Partial<SessionSpec> = {}): SessionSpec =>
  ({
    threadId: T,
    agent: { id: A, mode: "lead" },
    asker: "usr_olivia",
    turnId: "trn_1",
    traceId: "t",
    ...(talkFrom === undefined ? {} : { talkFrom }),
    ...over,
  }) as SessionSpec;

function world() {
  const h = harness();
  const dropped: string[] = [];
  let dropFails = false;
  const open = withFreshTalk(async () => ({}) as EngineSession, {
    db: h.db,
    now: () => NOW,
    drop: async (t) => {
      if (dropFails) throw new Error("the server stopped here");
      dropped.push(t);
      return 1;
    },
  });
  const remember = (): void => {
    saveResumeId(h.db, key, "sess_old", NOW);
    saveCompaction(h.db, {
      threadId: T, agentId: A, how: "vyre", upToSeq: 9, summary: "the lease of Pat", keep: "", used: null, window: null, at: NOW,
    });
  };
  const left = (): unknown[] => [resumeId(h.db, key), lastCompaction(h.db, T, A)?.summary ?? null];
  return { h, open, dropped, remember, left, failDrop: (on: boolean) => (dropFails = on) };
}

test("a new talk forgets the session and the summary of the older one, once, and so does going back", async () => {
  const w = world();
  w.remember();
  await w.open(spec(""));
  assert.deepEqual(w.left(), ["sess_old", "the lease of Pat"], "a chat that was never cut goes on as it was");
  await w.open(spec("msg_b"));
  assert.deepEqual(w.left(), [null, null]);
  assert.deepEqual(w.dropped, [T], "and the program still warm from before is closed");
  w.remember();
  await w.open(spec("msg_b"));
  assert.deepEqual(w.left(), ["sess_old", "the lease of Pat"], "the talk goes on in its own session");
  await w.open(spec(""));
  assert.deepEqual(w.left(), [null, null], "an answer for the older talk is not read by the session of the new one");
});

test("a talk nobody could tell, and a session that is not of the chat, change nothing", async () => {
  const w = world();
  w.remember();
  await w.open(spec());
  await w.open(spec("msg_b", { tools: "none" }));
  assert.deepEqual(w.left(), ["sess_old", "the lease of Pat"]);
  assert.equal(heldTalk(w.h.db, T, A), "");
});

test("a server that stops in the middle of forgetting forgets again at the next turn", async () => {
  const w = world();
  w.remember();
  w.failDrop(true);
  await w.open(spec("msg_b"));
  assert.equal(heldTalk(w.h.db, T, A), "", "the new talk is not written down before the old one is gone");
  w.remember();
  w.failDrop(false);
  await w.open(spec("msg_b"));
  assert.deepEqual(w.left(), [null, null]);
  assert.equal(heldTalk(w.h.db, T, A), "msg_b");
});

test("when the chat cannot say which talk it is, the talk the agent was in stands", async () => {
  const w = world();
  let down = false;
  const asked: unknown[] = [];
  const talkOf = talkReader(w.h.db, async (cap, input, as) => {
    asked.push([cap, input, as]);
    if (down) throw new Error("down");
    return { first: "msg_b", until: "msg_c" };
  });
  assert.deepEqual(await talkOf({ threadId: T, agentId: A, messageId: "msg_b" }), { first: "msg_b", until: "msg_c" });
  assert.deepEqual(asked, [["chat.talk", { threadId: T, messageId: "msg_b" }, undefined]], "asked by the server itself");
  await w.open(spec("msg_b"));
  down = true;
  assert.deepEqual(await talkOf({ threadId: T, agentId: A }), { first: "msg_b" });
  assert.deepEqual(await talkOf({ threadId: "thr_2", agentId: A }), {}, "a chat never cut is not cut now");
});

test("the summary made of a long chat holds the talk of now and nothing above it", async () => {
  const w = world();
  const store = sqlMessages(w.h.db, () => NOW);
  const said: StoredMessage[] = ["the lease of Pat", "a birthday card", "in blue"].map((body, i) =>
    store.append({ id: `msg_${"abc"[i]}`, threadId: T, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body }),
  );
  const called: string[] = [];
  const compactor = createCompactor({
    db: w.h.db,
    call: async (cap) => {
      called.push(cap);
      return { summary: "Asked: the lease of Pat" };
    },
    engine: () => ({ messages: () => said, agents: () => [] }) as unknown as TurnEngine,
    resolve: async () => null,
    open: async () => ({}) as EngineSession,
    now: () => NOW,
  });
  const req = { threadId: T, agentId: A, asker: "usr_olivia", keep: "", traceId: "t" };
  await compactor.run(req);
  assert.match(lastCompaction(w.h.db, T, A)!.summary, /lease of Pat[\s\S]*in blue/, "never cut: the whole chat");
  await w.open(spec("msg_b"));
  called.length = 0;
  await compactor.run(req);
  const { summary } = lastCompaction(w.h.db, T, A)!;
  assert.match(summary, /a birthday card[\s\S]*in blue/);
  assert.doesNotMatch(summary, /lease/);
  assert.equal(called.some((c) => c.startsWith("chat.transcript.")), false, "the running summary is of the whole chat, so it is not read");
});

test("the agent is told that older talk stands above, and is given neither its summary nor its pages", async () => {
  const message = { id: "msg_b", threadId: T, threadSeq: 4, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body: "a birthday card" } as StoredMessage;
  const call = async (cap: string): Promise<unknown> => {
    if (cap === "agents.get") return { agent: { agentId: A, name: "Ada" } };
    if (cap === "threads.get") return { thread: { kind: "chat", members: [{ kind: "person", id: "usr_olivia" }], agents: [] } };
    if (cap === "chat.transcript.summary") return { summary: "Asked: the lease of Pat" };
    throw new Error("no " + cap);
  };
  const input: TurnInput = {
    threadId: T, turnId: "trn_1", agent: { id: A, mode: "lead" }, history: [message], listeners: [], asker: "usr_olivia", trigger: message,
  };
  const builder = createContextBuilder({ call, now: () => NOW });
  const whole = await builder.build(input);
  assert.match(JSON.stringify(whole.sections), /lease of Pat/);
  assert.doesNotMatch(JSON.stringify(whole.sections), /older talk/);
  const cut = await builder.build({ ...input, fromSeq: 4 });
  assert.equal(cut.historyFromSeq, 4);
  assert.doesNotMatch(JSON.stringify(cut.sections), /lease of Pat/);
  assert.match(cut.sections.find((s) => s.id === "identity")!.text, /older talk.*chat_history_page/);
});

test("a new talk is not told the name the chat got from the older one, nor given the skill that name asks for", async () => {
  const message = { id: "msg_b", threadId: T, threadSeq: 4, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body: "hi" } as StoredMessage;
  const call = async (cap: string): Promise<unknown> => {
    if (cap === "agents.get") return { agent: { agentId: A, name: "Ada" } };
    if (cap === "threads.get")
      return { thread: { kind: "chat", title: "Connect our company", members: [{ kind: "person", id: "usr_olivia" }], agents: [] } };
    throw new Error("no " + cap);
  };
  const skill = { name: "connect-company", description: "d", tier: "vyre", body: "Ask for the domain first" };
  const skills = {
    index: async () => [skill],
    load: async (name: string) => (name === skill.name ? skill : null),
  } as unknown as NonNullable<Parameters<typeof createContextBuilder>[0]["skills"]>;
  const input: TurnInput = {
    threadId: T, turnId: "trn_1", agent: { id: A, mode: "lead" }, history: [message], listeners: [], asker: "usr_olivia", trigger: message,
  };
  const builder = createContextBuilder({ call, now: () => NOW, skills });
  const whole = JSON.stringify((await builder.build(input)).sections);
  assert.match(whole, /Connect our company/, "never cut: the chat is called by its name");
  assert.match(whole, /Ask for the domain first/);
  const cut = await builder.build({ ...input, fromSeq: 4 });
  assert.doesNotMatch(JSON.stringify(cut.sections), /Connect our company|Ask for the domain first/);
  assert.match(cut.sections.find((s) => s.id === "here")!.text, /This is a chat/, "it still knows where it is");
});

test("the server restarts between the first yes and the second: the second still goes on in the talk the work began in", async () => {
  const { db } = harness();
  let cards = 0;
  let line: string | undefined;
  const asked: Array<string | undefined> = [];
  const start = () => {
    const p = scriptedProvider({
      script: (i) =>
        (i.resumed || i.trigger?.body === "send both") && cards < 2
          ? [{ type: "tool_call", id: `c${++cards}`, name: "mail_send", input: {} }, { type: "done" }]
          : [{ type: "text", text: "ok" }, { type: "done" }],
    });
    const engine = createTurnEngine({
      holder: "host:s",
      openSession: p.openSession,
      queue: sqlQueue(db, () => NOW),
      messages: sqlMessages(db, () => NOW),
      waits: sqlWaits(db),
      callTool: toolRunnerFrom(async () => ({
        kind: "held", result: { ok: false, content: { held: true } }, taskId: `tsk_${cards}`, runId: `run_${cards}`,
      })),
      talkOf: async ({ messageId }) => {
        asked.push(messageId);
        return line === undefined ? {} : messageId === undefined || messageId === line ? { first: line } : { until: line };
      },
    });
    engine.openThread({ id: T, kind: "chat", starter: "usr_olivia", agents: [{ id: A, mode: "lead" }] });
    const say = (body: string): string => engine.receive({ threadId: T, author: { kind: "person", id: "usr_olivia" }, body }).messageId;
    return { p, engine, say };
  };
  const one = start();
  const began = one.say("send both");
  await one.engine.idle(T);
  line = one.say("a birthday card");
  await one.engine.idle(T);
  one.engine.resume("tsk_1", { approved: true });
  await one.engine.idle(T);
  const two = start();
  assert.notEqual(two.engine.resume("tsk_2", { approved: true }), null);
  await two.engine.idle(T);
  assert.equal(asked.at(-1), began);
  const read = two.p.sessions.at(-1)?.inputs[0]?.history.map((m) => m.body) ?? [];
  assert.ok(read.includes("send both") && !read.includes("a birthday card"), read.join(" | "));
});

test("a late answer keeps its talk when the server restarts, when the words it answers are deleted, and in the summary of a long chat", async () => {
  const { db } = harness();
  let line: string | undefined;
  const start = () => {
    const p = scriptedProvider({
      script: (i) =>
        i.resumed
          ? [{ type: "text", text: "sent both" }, { type: "done" }]
          : i.trigger?.body === "send both"
            ? [{ type: "tool_call", id: "c1", name: "mail_send", input: {} }, { type: "done" }]
            : [{ type: "text", text: "ok" }, { type: "done" }],
    });
    const engine = createTurnEngine({
      holder: "host:s",
      newId: mintEngineId, // an id is never given twice, also after a restart
      openSession: p.openSession,
      queue: sqlQueue(db, () => NOW),
      messages: sqlMessages(db, () => NOW),
      waits: sqlWaits(db),
      callTool: toolRunnerFrom(async () => ({ kind: "held", result: { ok: false, content: { held: true } }, taskId: "tsk_1", runId: "run_1" })),
      talkOf: async ({ messageId }) =>
        line === undefined ? {} : messageId === began ? { until: line } : { first: line },
    });
    engine.openThread({ id: T, kind: "chat", starter: "usr_olivia", agents: [{ id: A, mode: "lead" }] });
    const say = (body: string): string => engine.receive({ threadId: T, author: { kind: "person", id: "usr_olivia" }, body }).messageId;
    return { p, engine, say };
  };
  let began = "";
  const one = start();
  began = one.say("send both");
  await one.engine.idle(T);
  line = one.say("a birthday card");
  await one.engine.idle(T);
  assert.notEqual(one.engine.resume("tsk_1", { approved: true }), null);
  await one.engine.idle(T);
  assert.equal(one.engine.messages(T).at(-1)?.body, "sent both");
  db.run("DELETE FROM engine_messages WHERE id = ?", began);

  const two = start();
  two.say("make it blue");
  await two.engine.idle(T);
  assert.deepEqual(two.p.sessions.at(-1)?.inputs[0]?.history.map((m) => m.body), ["a birthday card", "ok", "make it blue"]);

  const w = { open: withFreshTalk(async () => ({}) as EngineSession, { db, now: () => NOW }) };
  await w.open(spec(line));
  await createCompactor({
    db,
    call: async () => ({}),
    engine: () => two.engine,
    resolve: async () => null,
    open: async () => ({}) as EngineSession,
    now: () => NOW,
  }).run({ threadId: T, agentId: A, asker: "usr_olivia", keep: "", traceId: "t" });
  const { summary } = lastCompaction(db, T, A)!;
  assert.match(summary, /a birthday card/);
  assert.doesNotMatch(summary, /sent both/);
});
