// A sentence from Home starts a talk of its own in the main chat (#adk4agpw): a line "Fresh context" goes in above it, and chat.talk tells the engine where a talk starts and ends.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { startFresh } from "../handlers/fresh-context.ts";
import { titleMake } from "../handlers/title.ts";
import { markRenamed } from "../handlers/title-state.ts";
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
  const answer = (threadId: string, body: string) => insertMessage(hn.ctx, threadId, { author: INTAKE, kind: "agent", body });
  const lines = () => hn.rows("SELECT body FROM chat_message ORDER BY threadSeq").map((r) => r["body"]);
  const talk = (threadId: string, messageId?: string) =>
    h["chat.talk"]!(hn.as({ kind: "service", id: "svc_host" }), { threadId, ...(messageId ? { messageId } : {}) });
  return { hn, say, answer, lines, talk };
}
const FRESH = "Fresh context";
const remove = (hn: Harness, threadId: string, messageId: string) => h["chat.delete_message"]!(hn.person(DANA), { threadId, messageId });

test("the first words in the chat have no line above them; the next ones from Home do", async () => {
  const w = world();
  const first = await w.say("one");
  assert.deepEqual(w.lines(), ["one"]);
  w.answer(first.threadId, "done");
  await w.say("two");
  assert.deepEqual(w.lines(), ["one", "done", FRESH, "two"]);
  const line = w.hn.rows("SELECT kind, author FROM chat_message WHERE body = ?", FRESH)[0]!;
  assert.deepEqual([line["kind"], line["author"]], ["system", DANA]);
  assert.equal(w.hn.named("message.received").length, 2, "the line wakes nobody");
});

test("asked twice with one key: one line and one message", async () => {
  const w = world();
  w.answer((await w.say("one")).threadId, "done");
  await w.say("two", undefined, "same");
  await w.say("two", undefined, "same");
  assert.deepEqual(w.lines(), ["one", "done", FRESH, "two"]);
});

test("files and called names go along from Home", async () => {
  const w = world();
  const first = await w.say("one");
  w.answer(first.threadId, "done");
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
  const first = await w.say("one");
  w.answer(first.threadId, "done");
  const ask = (more: Loose) => h["chat.to_assistant"]!(w.hn.person(DANA), more);
  const sent = await ask({ body: "", attachments: ["fil_b2"], idempotencyKey: "f2" });
  assert.deepEqual([sent.sent, sent.threadId], [true, first.threadId]);
  assert.deepEqual(w.lines(), ["one", "done", FRESH, ""]);
  assert.equal(await failure(() => ask({ body: " ", attachments: [], idempotencyKey: "f3" })), "validation.bad_input");
});

test("the server stops between the line and the message: asked again, or asked something else, there is one line", async () => {
  for (const body of ["two", "three"]) {
    const w = world();
    w.answer((await w.say("one")).threadId, "done");
    const real = w.hn.ctx.call!;
    const cut = {
      ...w.hn.person(DANA),
      call: async (cap: string, i: unknown) => {
        if (cap === "chat.post") throw new Error("stopped");
        return real.call(w.hn.person(DANA), cap, i);
      },
    } as Harness["ctx"];
    await assert.rejects(w.say("two", cut, "x"), /stopped/);
    assert.deepEqual(w.lines(), ["one", "done", FRESH]);
    await w.say(body, undefined, body === "two" ? "x" : "y");
    assert.deepEqual(w.lines(), ["one", "done", FRESH, body]);
  }
});

test("words sent while the agent works, or right after words nobody answered yet, belong to the same talk", async () => {
  let turns: Turn[] = [];
  const w = world({ turns: () => turns });
  const { threadId } = await w.say("one");
  await w.say("and this");
  assert.deepEqual(w.lines(), ["one", "and this"], "nobody answered yet, seconds later");
  w.hn.advance(2 * MIN);
  for (const state of ["queued", "running"]) {
    turns = [{ state }];
    await w.say(state);
  }
  assert.deepEqual(w.lines(), ["one", "and this", "queued", "running"], "it works on them now");
  turns = [{ state: "waiting" }];
  w.answer(threadId, "May I send it?");
  await w.say("something else");
  assert.deepEqual(w.lines().slice(-2), [FRESH, "something else"], "a card that waits does not hold the old talk open");
});

test("unanswered words from longer ago do not hold the talk open", async () => {
  const w = world();
  await w.say("one");
  w.hn.advance(MIN + 1);
  await w.say("two");
  assert.deepEqual(w.lines(), ["one", FRESH, "two"]);
});

test("the turns cannot be read: the message goes out, in the same talk", async () => {
  const w = world({
    turns: () => {
      throw new Error("busy");
    },
  });
  w.answer((await w.say("one")).threadId, "done");
  assert.equal((await w.say("two")).sent, true);
  assert.deepEqual(w.lines(), ["one", "done", "two"]);
});

test("a talk goes from the first words under its line to the first words under the next", async () => {
  const w = world();
  const one = await w.say("one");
  w.answer(one.threadId, "done");
  const two = await w.say("two");
  w.answer(one.threadId, "done too");
  const more = await h["chat.post"]!(w.hn.person(DANA), { threadId: one.threadId, body: "more", idempotencyKey: "m" });
  const late = w.answer(one.threadId, "and that");
  const three = await w.say("three");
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
  const { threadId } = await w.say("one");
  insertMessage(w.hn.ctx, threadId, { author: DANA, kind: "system", body: FRESH });
  const late = w.answer(threadId, "done");
  assert.deepEqual(await w.talk(threadId), {});
  assert.deepEqual(await w.talk(threadId, late.id), {});
});

test("the first words of a talk are deleted: the talk still starts there, at the next words that are left", async () => {
  const w = world();
  const one = await w.say("one");
  w.answer(one.threadId, "done");
  const two = await w.say("two");
  const more = await h["chat.post"]!(w.hn.person(DANA), { threadId: one.threadId, body: "more", idempotencyKey: "m" });
  await remove(w.hn, one.threadId, two.message.messageId);
  assert.deepEqual(await w.talk(one.threadId), { first: more.message.messageId });
  await remove(w.hn, one.threadId, more.message.messageId);
  assert.ok((await w.talk(one.threadId)).first, "never back into the older talk");
});

test("words a person typed that only look like the line are words", async () => {
  const w = world();
  const { threadId } = await w.say("one");
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: FRESH, idempotencyKey: "m" });
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: "two", idempotencyKey: "n" });
  assert.deepEqual(await w.talk(threadId), {});
});

test("only the server asks where a talk starts", async () => {
  const w = world();
  const { threadId } = await w.say("one");
  for (const ctx of [w.hn.person(DANA), w.hn.person(MAYA), w.hn.agent(INTAKE, DANA)])
    assert.equal(await failure(() => h["chat.talk"]!(ctx, { threadId })), "permission.no_grant");
});

const titleOf = (hn: Harness, id: string): unknown => hn.rows("SELECT title FROM chat_thread WHERE id = ?", id)[0]?.["title"];
const name = (w: ReturnType<typeof world>, threadId: string) => titleMake(w.hn.person(DANA), { threadId });

test("a new talk from Home does not carry the old name; it is named from its own first request", async () => {
  const w = world();
  const { threadId } = await w.say("Fix Claude Code on my computer");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Fixing Claude Code", threadId);
  w.answer(threadId, "done");
  await w.say("hi");
  assert.equal(titleOf(w.hn, threadId), "Mira", "only the agent, as a chat with no topic yet");
  assert.equal(w.hn.named("thread.updated").length > 0, true, "an open window is told");
  w.answer(threadId, "hello");
  assert.equal((await name(w, threadId)).made, false, "a greeting names nothing, and the older talk is not asked");
  assert.equal(titleOf(w.hn, threadId), "Mira");
  await w.say("Plan the autumn dinner for the whole team", w.hn.person(DANA), "more");
  assert.equal((await name(w, threadId)).made, true);
  assert.match(String(titleOf(w.hn, threadId)), /autumn dinner/);
});

test("a name a person typed goes with its talk too, and is still found above it", async () => {
  const w = world();
  const { threadId } = await w.say("Fix Claude Code on my computer");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "My own name", threadId);
  markRenamed(w.hn.person(DANA), threadId);
  w.answer(threadId, "done");
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: "thanks", idempotencyKey: "thanks" });
  assert.equal(titleOf(w.hn, threadId), "My own name", "it stays as long as its talk goes on");
  w.answer(threadId, "gladly");
  await w.say("hi");
  assert.equal(titleOf(w.hn, threadId), "Mira", "only the agent, as a chat with no topic yet");
  const lines = w.hn.rows("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", threadId);
  assert.deepEqual(lines.map((l) => l["body"]), ["Fresh context. Above: My own name"]);
  w.answer(threadId, "hello");
  assert.equal((await name(w, threadId)).made, false, "a greeting names nothing");
  assert.equal(titleOf(w.hn, threadId), "Mira");
  await w.say("Plan the autumn dinner for the whole team", w.hn.person(DANA), "more");
  assert.equal((await name(w, threadId)).made, true, "the old typed name does not stop the new talk from getting one");
  assert.match(String(titleOf(w.hn, threadId)), /autumn dinner/);
});

test("a name typed during the talk of now is not replaced by a made one", async () => {
  const w = world();
  const { threadId } = await w.say("Fix Claude Code on my computer");
  w.answer(threadId, "done");
  await w.say("Plan the autumn dinner for the whole team");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "My own name", threadId);
  markRenamed(w.hn.person(DANA), threadId);
  w.answer(threadId, "sure");
  assert.equal((await name(w, threadId)).made, false);
  assert.equal(titleOf(w.hn, threadId), "My own name");
});

test("a name still being made for the older talk does not land on the new one", async () => {
  let cut = (): void => {};
  const w = world({ titling: () => cut() });
  const { threadId } = await w.say("Plan the autumn dinner for the whole team");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = '' WHERE id = ?", threadId);
  w.answer(threadId, "sure");
  cut = () => startFresh(w.hn.person(DANA), threadId, DANA, "Mira");
  const account = { ref: "#Dana_OpenRouter", driver: "openrouter" };
  assert.equal((await titleMake(w.hn.person(DANA), { threadId, account })).made, false);
  assert.equal(titleOf(w.hn, threadId), "Mira");
});

test("the older talk's name stays on the line between them, and search finds it there", async () => {
  const w = world();
  const { threadId } = await w.say("Fix it on my computer");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "Repairing the printer", threadId);
  w.answer(threadId, "done");
  await w.say("hi");
  const line = w.hn.rows("SELECT id, body FROM chat_message WHERE thread = ? AND kind = 'system'", threadId);
  assert.deepEqual(line.map((l) => l["body"]), ["Fresh context. Above: Repairing the printer"]);
  const find = async (q: string) => ((await h["chat.search"]!(w.hn.person(DANA), { q, mode: "keyword" })) as { hits: Array<{ messageId: string }> }).hits.map((x) => x.messageId);
  assert.deepEqual(await find("printer"), [line[0]!["id"]]);
  const shown = (await h["chat.search"]!(w.hn.person(DANA), { q: "printer", mode: "keyword" })) as { hits: Array<{ snippet: string }> };
  assert.equal(shown.hits[0]!.snippet, "Repairing the printer", "the person reads the name, not the line's own words");
  assert.deepEqual(await find("context above"), [], "the line's own words are not words to find");
});

test("the first request in a brand new main chat names it", async () => {
  const w = world();
  const { threadId } = await w.say("Plan the autumn dinner for the whole team");
  assert.equal(titleOf(w.hn, threadId), "Mira");
  w.answer(threadId, "sure");
  assert.equal((await name(w, threadId)).made, true);
  assert.match(String(titleOf(w.hn, threadId)), /autumn dinner/);
});
