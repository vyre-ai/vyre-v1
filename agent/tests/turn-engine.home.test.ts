// Words typed on Home become a job with a thread of its own at the agent's first real act. The server may stop at any moment in between: the job is never lost, never done twice, and a Stop pressed on Home reaches it.
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryLeases, createMemoryMessages, createMemoryQueue, createTurnEngine, scriptedProvider } from "../src/turn-engine/index.ts";
import type { DriverEvent, OpenThread } from "../src/turn-engine/index.ts";
import { createMemoryJournal } from "../src/turn-engine/journal.ts";
import { gate, until } from "../src/turn-engine/harness.ts";
import { HOME, HOME_NOTE, HOME_OPENING, jobAbout, MOVED_MARK, OWN_THREAD } from "../src/turn-engine/home-turn.ts";

const dana = { kind: "person" as const, id: "usr_dana" };
const thread = (id = "T"): OpenThread => ({ id, kind: "chat", starter: "usr_dana", agents: [{ id: "juno", mode: "lead" }] });
type Where = "thread" | "here" | "gone";
type Asked = (q: { threadId: string; messageId: string; stay?: boolean }) => Promise<{ where: Where }>;
const send = (id: string): DriverEvent => ({ type: "tool_call", id, name: "send_mail", input: {} });
const look = (id: string): DriverEvent => ({ type: "tool_call", id, name: "read_mail", input: {} });
const text = (t: string): DriverEvent => ({ type: "text", text: t });
const done: DriverEvent = { type: "done" };

const store = () => ({ queue: createMemoryQueue(), messages: createMemoryMessages(), journal: createMemoryJournal() });
type Store = ReturnType<typeof store>;

/** One server on `data`. A new one on the same data is the start after a power failure: the old one never says another word. */
function server(name: string, data: Store, ownThread: Asked, script: Parameters<typeof scriptedProvider>[0]["script"], did: string[], more: Partial<Parameters<typeof scriptedProvider>[0]> = {}) {
  const p = scriptedProvider({ ...more, script });
  const engine = createTurnEngine({
    ...data,
    leases: createMemoryLeases(),
    holder: `host:${name}`,
    openSession: p.openSession,
    ownThread,
    toolSafety: (n) => (n.startsWith("read_") ? "read" : "unsafe"),
    callTool: async (c, ctx) => {
      if (!c.name.startsWith("read_")) {
        const held = await engine.beforeAct(ctx.threadId, "juno");
        if (held !== null) return { ok: false, content: { message: held } };
      }
      did.push(`${ctx.threadId}:${c.id}`);
      return { ok: true, content: {} };
    },
  });
  engine.openThread(thread());
  const type = (body: string): string => engine.receive({ threadId: "T", author: dana, body, about: HOME }).messageId;
  return { engine, p, type };
}
const said = (e: ReturnType<typeof createTurnEngine>): string[] => e.messages("T").filter((m) => m.author.kind === "agent").map((m) => m.body);
const never = new Promise<never>(() => {});

test("the first act opens the thread: nothing is done or said on Home, and the next turn there knows the job is elsewhere", async () => {
  const did: string[] = [];
  const asked: string[] = [];
  const s = server("a", store(), async (q) => (asked.push(q.messageId), { where: "thread" }), (i) => (i.trigger?.body === "Hi" ? [text("Hello."), done] : [text("On it."), look("r1"), send("c1"), text("Done."), done]), did);
  const m1 = s.type("Mail Noah");
  await s.engine.idle("T");
  assert.deepEqual(did, ["T:r1"], "reading is free, the act is not done here");
  assert.deepEqual(asked, [m1]);
  assert.deepEqual(said(s.engine), []);
  assert.equal(s.engine.queue("T")[0]!.stopReason, OWN_THREAD);
  s.type("Hi");
  await s.engine.idle("T");
  assert.deepEqual(said(s.engine), ["Hello."]);
  const history = s.p.sessions.flatMap((x) => x.inputs).at(-1)!.history.map((m) => m.body);
  assert.deepEqual(history.slice(0, 2), ["Mail Noah", MOVED_MARK]);
});

test("words from Home are given what was said before, and the agent is told they may be a new subject", async () => {
  const s = server("a", store(), async () => ({ where: "here" }), [text("Noted."), done], []);
  s.engine.receive({ threadId: "T", author: dana, body: "the client is Ana" });
  await s.engine.idle("T");
  s.type("Hi");
  await s.engine.idle("T");
  const [inChat, fromHome] = s.p.sessions.flatMap((x) => x.inputs);
  assert.ok(!(inChat!.notice ?? "").includes(HOME_NOTE), "words typed in the chat are not marked");
  assert.ok(fromHome!.notice?.includes(HOME_NOTE));
  assert.ok(fromHome!.history.some((m) => m.body === "the client is Ana"));
});

test("a job that stays in the main chat is done there, and acts side by side ask once", async () => {
  const did: string[] = [];
  let asked = 0;
  const s = server("a", store(), async () => (asked++, { where: "here" }), [send("c1"), send("c2"), text("Done."), done], did);
  s.type("Mail Noah");
  await until(() => s.engine.queue("T")[0]?.state === "running");
  const both = await Promise.all([s.engine.beforeAct("T", "juno"), s.engine.beforeAct("T", "juno")]);
  await s.engine.idle("T");
  assert.deepEqual(both, [null, null]);
  assert.equal(asked, 1);
  assert.deepEqual(did, ["T:c1", "T:c2"]);
  assert.deepEqual(said(s.engine), ["Done."]);
  assert.equal(s.engine.queue("T")[0]!.about, undefined);
});

test("the thread can not be opened: the job is done in the main chat, once", async () => {
  const did: string[] = [];
  const asked: (boolean | undefined)[] = [];
  const s = server("a", store(), async (q) => {
    asked.push(q.stay);
    if (q.stay !== true) throw new Error("no room");
    return { where: "here" };
  }, [send("c1"), send("c2"), text("Done."), done], did);
  s.type("Mail Noah");
  await s.engine.idle("T");
  assert.deepEqual(did, ["T:c1", "T:c2"]);
  assert.deepEqual(asked, [undefined, true]);
  assert.deepEqual(said(s.engine), ["Done."]);
});

test("the thread did open but the answer was lost: nothing is done in the main chat", async () => {
  const did: string[] = [];
  const s = server("a", store(), async (q) => {
    if (q.stay !== true) throw new Error("the answer was lost");
    return { where: "thread" };
  }, [send("c1"), text("Done."), done], did);
  s.type("Mail Noah");
  await s.engine.idle("T");
  assert.deepEqual([did, said(s.engine)], [[], []]);
  assert.equal(s.engine.queue("T")[0]!.stopReason, OWN_THREAD);
});

test("the chat does not answer at all: nothing is done, and the next try asks again", async () => {
  const did: string[] = [];
  let asked = 0;
  const s = server("a", store(), async () => {
    if (++asked <= 2) throw new Error("away");
    return { where: "here" };
  }, [send("c1"), send("c2"), text("Done."), done], did);
  s.type("Mail Noah");
  await s.engine.idle("T");
  assert.deepEqual(did, ["T:c2"]);
  assert.equal(asked, 3);
});

test("words typed while a job is looked into wait for a turn of their own, and the first turn does not read them", async () => {
  const hold = gate();
  const s = server("a", store(), async () => ({ where: "thread" }), [text("ok"), done], [], { beforeEvent: async (i) => (i === 0 ? hold.wait : undefined) });
  s.type("one");
  s.type("two");
  await until(() => s.p.sends() === 1);
  assert.deepEqual(s.engine.queue("T").map((r) => r.state), ["running", "queued"]);
  assert.ok(!s.p.sessions[0]!.inputs[0]!.history.some((m) => m.body === "two"));
  hold.open();
  await s.engine.idle("T");
  assert.equal(s.p.sends(), 2);
});

test("the server stops after the agent only read: it runs again, quietly", async () => {
  const data = store();
  const did: string[] = [];
  let reached = false;
  const a = server("a", data, () => never, [look("r1"), text("x"), done], did, {
    beforeEvent: async (i) => {
      if (i !== 1) return;
      reached = true;
      await never;
    },
  });
  a.type("Mail Noah");
  await until(() => reached);
  const b = server("b", data, async () => ({ where: "thread" }), [send("c1"), done], did);
  b.engine.recover("T");
  await b.engine.idle("T");
  assert.equal(b.engine.events("T").some((e) => e.type === "turn.failed"), false, "nobody is told of a failure");
  assert.equal(b.engine.queue("T")[0]!.stopReason, OWN_THREAD);
  assert.deepEqual(did, ["T:r1"]);
});

test("the server stops while the thread is being opened: the next one asks again before the agent says a word", async () => {
  const data = store();
  const did: string[] = [];
  let asking = false;
  const a = server("a", data, () => ((asking = true), never), [send("c1"), done], did);
  const m1 = a.type("Mail Noah");
  await until(() => asking);
  assert.equal(data.queue.list("T")[0]!.about, HOME_OPENING, "on record before the chat is asked");
  const asked: string[] = [];
  const b = server("b", data, async (q) => (asked.push(q.messageId), { where: "thread" }), [text("again"), done], did);
  b.engine.recover("T");
  await b.engine.idle("T");
  assert.deepEqual(asked, [m1]);
  assert.equal(b.p.sends(), 0, "the AI is not asked a second time on Home");
  assert.deepEqual([did, said(b.engine)], [[], []]);
});

test("the server stops after an act in the main chat: it is not done a second time", async () => {
  const data = store();
  const did: string[] = [];
  let reached = false;
  const a = server("a", data, async () => ({ where: "here" }), [send("c1"), text("x"), done], did, {
    beforeEvent: async (i) => {
      if (i !== 1) return;
      reached = true;
      await never;
    },
  });
  a.type("Mail Noah");
  await until(() => reached);
  const b = server("b", data, async () => ({ where: "thread" }), [send("c1"), done], did);
  b.engine.recover("T");
  await b.engine.idle("T");
  assert.deepEqual(did, ["T:c1"]);
});

for (const stopped of [true, false])
  test(stopped ? "Stop on Home while the thread is being opened reaches the job in it" : "without a Stop the job in the thread is done", async () => {
    const did: string[] = [];
    const opened = gate();
    let asking = false;
    const s = server("a", store(), async () => {
      asking = true;
      await opened.wait;
      return { where: "thread" };
    }, [send("c1"), text("Sent."), done], did);
    const m1 = s.type("Mail Noah");
    await until(() => asking);
    const stop = stopped ? s.engine.stop("T", { by: { id: "usr_dana", kind: "person" } }) : null;
    s.engine.openThread(thread("J"));
    s.engine.receive({ threadId: "J", author: dana, body: "Mail Noah", about: jobAbout("T", m1) });
    opened.open();
    await stop;
    await s.engine.idle("T");
    await s.engine.idle("J");
    assert.deepEqual(did, stopped ? [] : ["J:c1"]);
    assert.equal(s.engine.events("J").some((e) => e.type === "turn.cancelled"), stopped);
  });
