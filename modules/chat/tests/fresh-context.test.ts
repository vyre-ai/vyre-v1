// The main chat is one continuing talk: words from Home draw no line in it. A clean start is only for when the person asks (startFresh): a line "Fresh context" goes in, and chat.talk tells the engine where a talk starts and ends.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { titleMake } from "../handlers/title.ts";
import { markRenamed } from "../handlers/title-state.ts";
import { startFresh } from "../handlers/fresh-context.ts";
import { insertMessage } from "../projections.ts";
import { DANA, DRAFTER, INTAKE, MAYA, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const MIN = 60_000;
type Turn = { state: string };

function world(o: { turns?: () => Turn[]; titling?: () => void } = {}) {
  const hn = harness({
    real: ["chat.post", "threads.main", "chat.messages.list"],
    calls: {
      "agents.assistant_of": () => ({ agentId: INTAKE }),
      "agents.get": () => ({ agent: { id: INTAKE, name: "Mira" } }),
      "engine.accounts.list": () => ({ accounts: [{ status: "ok" }] }),
      "engine.turns.list": (i) => ({
        turns: (o.turns?.() ?? []).filter((t) => !Array.isArray(i["state"]) || i["state"].includes(t.state)),
      }),
      "files.resolve": () => ({ file: null }),
      "engine.models.list": () => ({ models: [{ provider: "openrouter", model: "google/gemini-flash-lite", allowed: true, pricing: { prompt: "0.0000001", completion: "0.0000004" } }] }),
      "engine.complete": () => (o.titling?.(), { text: "Autumn dinner plan" }),
    },
  });
  let n = 0;
  const say = (body: string, ctx = hn.person(DANA), key = `k${++n}`) =>
    h["chat.to_assistant"]!(ctx, { body, idempotencyKey: key });
  /** A clean start the person asked for, then the words. */
  // the main chat is made with the first words, so before them there is nothing to draw a line in
  let main: string | undefined;
  const sayFresh: typeof say = async (body, ctx, key) => {
    if (main) startFresh(hn.ctx, main, DANA, "Mira");
    const sent = await say(body, ctx, key);
    main = sent.threadId as string;
    return sent;
  };
  const answer = (threadId: string, body: string) => insertMessage(hn.ctx, threadId, { author: INTAKE, kind: "agent", body });
  const lines = () => hn.rows("SELECT body FROM chat_message ORDER BY threadSeq").map((r) => r["body"]);
  const talk = (threadId: string, messageId?: string) =>
    h["chat.talk"]!(hn.as({ kind: "service", id: "svc_host" }), { threadId, ...(messageId ? { messageId } : {}) });
  return { hn, say, sayFresh, answer, lines, talk };
}
const FRESH = "Fresh context";
const remove = (hn: Harness, threadId: string, messageId: string) => h["chat.delete_message"]!(hn.person(DANA), { threadId, messageId });

test("a message from Home later on starts a new talk, with the older one above the line", async () => {
  const w = world();
  const first = await w.say("the client is Ana");
  w.answer(first.threadId, "noted");
  w.hn.advance(60 * MIN);
  await w.say("Hi");
  w.answer(first.threadId, "hello");
  await w.say("who is the client?");
  const drawn = w.lines() as string[];
  assert.deepEqual(drawn.filter((b) => !b.startsWith(FRESH)), ["the client is Ana", "noted", "Hi", "hello", "who is the client?"]);
  assert.equal(drawn.findIndex((b) => b.startsWith(FRESH)), 2, "one line, between the old talk and Hi");
  assert.equal(drawn.filter((b) => b.startsWith(FRESH)).length, 1, "words within a minute stay together");
});

test("the first words in the chat have no line above them; the next ones after a clean start do", async () => {
  const w = world();
  const first = await w.sayFresh("one");
  assert.deepEqual(w.lines(), ["one"]);
  w.answer(first.threadId, "done");
  await w.sayFresh("two");
  assert.deepEqual(w.lines(), ["one", "done", FRESH, "two"]);
  const line = w.hn.rows("SELECT kind, author FROM chat_message WHERE body = ?", FRESH)[0]!;
  assert.deepEqual([line["kind"], line["author"]], ["system", DANA]);
  assert.equal(w.hn.named("message.received").length, 2, "the line wakes nobody");
});

test("Home words that ask for a clean start get one, and words that only mention it do not", async () => {
  const w = world();
  const first = await w.say("one");
  w.answer(first.threadId, "done");
  for (const plain of ["new topic ideas for the blog", "can we start fresh tomorrow"]) await w.say(plain);
  assert.ok(!w.lines().includes(FRESH));
  w.answer(first.threadId, "done");
  await w.say("New topic: the lease", undefined, "asks");
  await w.say("New topic: the lease", undefined, "asks");
  assert.deepEqual(w.lines().slice(-2), [FRESH, "New topic: the lease"]);
  assert.equal(w.lines().filter((l) => l === FRESH).length, 1);
});

test("asked twice with one key: one line and one message", async () => {
  const w = world();
  w.answer((await w.sayFresh("one")).threadId, "done");
  await w.sayFresh("two", undefined, "same");
  await w.sayFresh("two", undefined, "same");
  assert.deepEqual(w.lines(), ["one", "done", FRESH, "two"]);
});

test("files and called names go along from Home", async () => {
  const w = world();
  const first = await w.sayFresh("one");
  w.answer(first.threadId, "done");
  startFresh(w.hn.ctx, first.threadId, DANA, "Mira");
  const ask = (more: Loose) => h["chat.to_assistant"]!(w.hn.person(DANA), more);
  const mentions = [{ kind: "agent", id: DRAFTER }];
  const sent = { body: "look", attachments: ["fil_a1"], mentions, idempotencyKey: "f1" };
  assert.deepEqual((await ask(sent)).message.attachments, ["fil_a1"]);
  await ask(sent);
  const asked = w.hn.callLog.filter((c) => c.cap === "chat.post").at(-1)!;
  assert.deepEqual((asked.input as Loose).mentions, mentions);
  assert.deepEqual(w.lines(), ["one", "done", FRESH, "look"], "asked twice is still one line and one message");
  const named = await ask({ body: "next", idempotencyKey: "f2" });
  assert.notEqual(named.threadId, first.threadId, "the called agent came into that chat, so it is no longer theirs alone: Home goes on in a new one");
});

test("a file goes from Home without words, below a new line; nothing at all does not", async () => {
  const w = world();
  const first = await w.sayFresh("one");
  w.answer(first.threadId, "done");
  startFresh(w.hn.ctx, first.threadId, DANA, "Mira");
  const ask = (more: Loose) => h["chat.to_assistant"]!(w.hn.person(DANA), more);
  const sent = await ask({ body: "", attachments: ["fil_b2"], idempotencyKey: "f2" });
  assert.deepEqual([sent.sent, sent.threadId], [true, first.threadId]);
  assert.deepEqual(w.lines(), ["one", "done", FRESH, ""]);
  assert.equal(await failure(() => ask({ body: " ", attachments: [], idempotencyKey: "f3" })), "validation.bad_input");
});

test("a clean start right after words nobody answered yet stays in the same talk", async () => {
  const w = world();
  await w.say("one");
  await w.sayFresh("and this");
  assert.deepEqual(w.lines(), ["one", "and this"], "nobody answered yet, seconds later");
});

test("unanswered words from longer ago do not hold the talk open", async () => {
  const w = world();
  await w.sayFresh("one");
  w.hn.advance(MIN + 1);
  await w.sayFresh("two");
  assert.deepEqual(w.lines(), ["one", FRESH, "two"]);
});

test("a talk goes from the first words under its line to the first words under the next", async () => {
  const w = world();
  const one = await w.sayFresh("one");
  w.answer(one.threadId, "done");
  const two = await w.sayFresh("two");
  w.answer(one.threadId, "done too");
  const more = await h["chat.post"]!(w.hn.person(DANA), { threadId: one.threadId, body: "more", idempotencyKey: "m" });
  const late = w.answer(one.threadId, "and that");
  const three = await w.sayFresh("three");
  const [a, b, c] = [one, two, three].map((x) => x.message.messageId as string);
  const t = one.threadId;
  assert.deepEqual(await w.talk(t, a), { until: b }, "before the first line there is no start to give");
  assert.deepEqual(await w.talk(t, b), { first: b, until: c });
  assert.deepEqual(await w.talk(t, more.message.messageId), { first: b, until: c });
  assert.deepEqual(await w.talk(t, late.id), { first: b, until: c });
  assert.deepEqual(await w.talk(t, c), { first: c });
  assert.deepEqual(await w.talk(t), { first: c }, "with no message: the talk of now");
  assert.deepEqual(await w.talk(t, "msg_nowhere"), { first: c });
  assert.deepEqual(contractErrors("chat.talk", "out", await w.talk(t, b)), []);
});

test("a line with no words of a person under it starts nothing", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("one");
  insertMessage(w.hn.ctx, threadId, { author: DANA, kind: "system", body: FRESH });
  const late = w.answer(threadId, "done");
  assert.deepEqual(await w.talk(threadId), {});
  assert.deepEqual(await w.talk(threadId, late.id), {});
});

test("the first words of a talk are deleted: the talk still starts there, at the next words that are left", async () => {
  const w = world();
  const one = await w.sayFresh("one");
  w.answer(one.threadId, "done");
  const two = await w.sayFresh("two");
  const more = await h["chat.post"]!(w.hn.person(DANA), { threadId: one.threadId, body: "more", idempotencyKey: "m" });
  await remove(w.hn, one.threadId, two.message.messageId);
  assert.deepEqual(await w.talk(one.threadId), { first: more.message.messageId });
  await remove(w.hn, one.threadId, more.message.messageId);
  assert.ok((await w.talk(one.threadId)).first, "never back into the older talk");
});

test("words a person typed that only look like the line are words", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("one");
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: FRESH, idempotencyKey: "m" });
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: "two", idempotencyKey: "n" });
  assert.deepEqual(await w.talk(threadId), {});
});

test("only the server asks where a talk starts", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("one");
  for (const ctx of [w.hn.person(DANA), w.hn.person(MAYA), w.hn.agent(INTAKE, DANA)])
    assert.equal(await failure(() => h["chat.talk"]!(ctx, { threadId })), "permission.no_grant");
});

const titleOf = (hn: Harness, id: string): unknown => hn.rows("SELECT title FROM chat_thread WHERE id = ?", id)[0]?.["title"];
const name = (w: ReturnType<typeof world>, threadId: string) => titleMake(w.hn.person(DANA), { threadId });

const above = (w: ReturnType<typeof world>, id: string): unknown[] => w.hn.rows("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system' ORDER BY threadSeq", id).map((l) => l["body"]);

test("the main chat keeps the agent's name through every talk, and the line carries the older talk's name", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("Fix Claude Code on my computer");
  w.answer(threadId, "done");
  await w.sayFresh("hi");
  assert.equal(titleOf(w.hn, threadId), "Mira");
  assert.deepEqual(above(w, threadId), ["Fresh context. Above: Fix Claude Code"]);
});

test("a name the chat had from an earlier version gives way to the agent's, and is carried on the line", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("Fix Claude Code on my computer");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "My own name", threadId);
  markRenamed(w.hn.person(DANA), threadId);
  w.answer(threadId, "done");
  await w.sayFresh("hi");
  assert.equal(titleOf(w.hn, threadId), "Mira");
  assert.equal(w.hn.named("thread.updated").length > 0, true, "an open window is told");
  assert.deepEqual(above(w, threadId), ["Fresh context. Above: My own name"]);
});

test("a name typed during the talk of now is not replaced by a made one", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("Fix Claude Code on my computer");
  w.answer(threadId, "done");
  await w.sayFresh("Plan the autumn dinner for the whole team");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "My own name", threadId);
  markRenamed(w.hn.person(DANA), threadId);
  w.answer(threadId, "sure");
  assert.equal((await name(w, threadId)).made, false);
  assert.equal(titleOf(w.hn, threadId), "My own name");
});

test("the older talk's name stays on the line between them, and search finds it there", async () => {
  const w = world();
  const { threadId } = await w.sayFresh("Fix it on my computer");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Repairing the printer", threadId);
  w.answer(threadId, "done");
  await w.sayFresh("hi");
  const line = w.hn.rows("SELECT id, body FROM chat_message WHERE thread = ? AND kind = 'system'", threadId);
  assert.deepEqual(line.map((l) => l["body"]), ["Fresh context. Above: Repairing the printer"]);
  const find = async (q: string) => ((await h["chat.search"]!(w.hn.person(DANA), { q, mode: "keyword" })) as { hits: Array<{ messageId: string }> }).hits.map((x) => x.messageId);
  assert.deepEqual(await find("printer"), [line[0]!["id"]]);
  const shown = (await h["chat.search"]!(w.hn.person(DANA), { q: "printer", mode: "keyword" })) as { hits: Array<{ snippet: string }> };
  assert.equal(shown.hits[0]!.snippet, "Repairing the printer", "the person reads the name, not the line's own words");
  assert.deepEqual(await find("context above"), [], "the line's own words are not words to find");
});

test("nothing that is said names the main chat, and no model is asked to", async () => {
  let asked = 0;
  const w = world({ titling: () => asked++ });
  const { threadId } = await w.sayFresh("Plan the autumn dinner for the whole team");
  w.answer(threadId, "sure");
  const account = { ref: "#Dana_OpenRouter", driver: "openrouter" };
  assert.equal((await titleMake(w.hn.person(DANA), { threadId, account })).made, false);
  assert.deepEqual([titleOf(w.hn, threadId), asked], ["Mira", 0]);
});
