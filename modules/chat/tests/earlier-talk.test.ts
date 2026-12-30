// The list of chats names the talk before the one of now, so a person finds yesterday's talk without searching: one line, for a week, and it opens where that talk began.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { insertMessage } from "../projections.ts";
import { DANA, INTAKE, contractErrors, harness } from "../fixtures/harness.ts";
import { startFresh } from "../handlers/fresh-context.ts";
import { markRenamed } from "../handlers/title-state.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const DAY = 86_400_000;

function world() {
  const hn = harness({
    real: ["chat.post", "threads.main", "chat.messages.list"],
    calls: {
      "agents.assistant_of": () => ({ agentId: INTAKE }),
      "agents.get": () => ({ agent: { id: INTAKE, name: "Mira" } }),
      "engine.turns.list": () => ({ turns: [] }),
      "files.resolve": () => ({ file: null }),
    },
  });
  let n = 0;
  let main: string | undefined;
  /** One whole talk, started clean and said from Home: the words, the answer, and the name the chat got from it. */
  const talk = async (body: string, title?: string): Promise<{ threadId: string; messageId: string }> => {
    if (main) startFresh(hn.ctx, main, DANA, "Mira");
    const sent = await h["chat.to_assistant"]!(hn.person(DANA), { body, idempotencyKey: `k${++n}` });
    main = sent.threadId as string;
    insertMessage(hn.ctx, sent.threadId, { author: INTAKE, kind: "agent", body: "done" });
    if (title) hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", title, sent.threadId);
    return { threadId: sent.threadId, messageId: sent.message.messageId };
  };
  const list = () => h["chat.recent"]!(hn.person(DANA), {});
  const before = async (): Promise<Loose | undefined> => {
    const l = await list();
    return [...l["today"], ...l["yesterday"], ...l["earlier"]][0].before;
  };
  return { hn, talk, list, before };
}

test("the talk before this one is named, with the message it began at", async () => {
  const w = world();
  const printer = await w.talk("fix the printer", "Repairing the printer");
  assert.equal(await w.before(), undefined, "it is the talk of now, and the row itself has its name");
  const said = w.hn.ctx.now();
  w.hn.advance(DAY);
  await w.talk("plan the dinner", "Autumn dinner");
  assert.deepEqual(await w.before(), { title: "Repairing the printer", messageId: printer.messageId, at: said });
  assert.deepEqual(contractErrors("chat.recent", "out", await w.list()), []);
});

test("only the newest earlier talk is named, from its own first words", async () => {
  const w = world();
  await w.talk("fix the printer", "Repairing the printer");
  const dinner = await w.talk("plan the dinner", "Autumn dinner");
  await w.talk("write to Sam", "A letter to Sam");
  const b = (await w.before())!;
  assert.deepEqual([b["title"], b["messageId"]], ["Autumn dinner", dinner.messageId]);
});

test("a talk that never got a name does not hide the one before it", async () => {
  const w = world();
  const printer = await w.talk("fix the printer", "Repairing the printer");
  await w.talk("hi");
  await w.talk("plan the dinner", "Autumn dinner");
  const b = (await w.before())!;
  assert.deepEqual([b["title"], b["messageId"]], ["Repairing the printer", printer.messageId]);
});

test("a week after its last words it leaves the list", async () => {
  const w = world();
  await w.talk("fix the printer", "Repairing the printer");
  w.hn.advance(7 * DAY);
  await w.talk("plan the dinner", "Autumn dinner");
  assert.equal((await w.before())?.["title"], "Repairing the printer");
  w.hn.advance(1);
  assert.equal(await w.before(), undefined);
});

test("two talks with one name are not named twice", async () => {
  const w = world();
  await w.talk("fix the printer", "Repairing the printer");
  await w.talk("the printer again", "Repairing the printer");
  assert.equal(await w.before(), undefined);
});

test("deleted first words: it opens at the next that are left; with none left it is gone", async () => {
  const w = world();
  const { threadId, messageId } = await w.talk("fix the printer", "Repairing the printer");
  await w.talk("plan the dinner", "Autumn dinner");
  const answer = w.hn.rows("SELECT id FROM chat_message WHERE kind = 'agent' ORDER BY threadSeq")[0]!["id"];
  await h["chat.delete_message"]!(w.hn.person(DANA), { threadId, messageId });
  assert.equal((await w.before())?.["messageId"], answer);
  w.hn.ctx.db.run("UPDATE chat_message SET deleted_at = 1 WHERE id = ?", answer);
  assert.equal(await w.before(), undefined);
});

test("a talk from before the reader may read is not named", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer", "Repairing the printer");
  w.hn.advance(DAY);
  await w.talk("plan the dinner", "Autumn dinner");
  w.hn.ctx.db.run("UPDATE chat_thread_member SET fromAt = ? WHERE thread = ? AND principal = ?", w.hn.ctx.now() - 1, threadId, DANA);
  assert.equal(await w.before(), undefined);
});

test("words a person typed that look like the line name nothing", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer", "Repairing the printer");
  await h["chat.post"]!(w.hn.person(DANA), { threadId, body: "Fresh context. Above: Payday", idempotencyKey: "m" });
  assert.equal(await w.before(), undefined);
});

test("a chat that was sealed after it names no earlier talk", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer", "Repairing the printer");
  await w.talk("plan the dinner", "Autumn dinner");
  assert.equal((await w.before())?.["title"], "Repairing the printer");
  w.hn.ctx.db.run('INSERT INTO chat_private ("thread", "owner", "keyId", "sealedAt") VALUES (?, ?, ?, ?)', threadId, DANA, "key", 1);
  assert.equal(await w.before(), undefined);
});

test("a talk a person named leaves that name, and the next talk leaves one from its own first request", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer", "Repairing the printer");
  await w.talk("plan the autumn dinner", "Autumn dinner");
  w.hn.ctx.db.run("UPDATE chat_thread SET title = ? WHERE id = ?", "My own name", threadId);
  markRenamed(w.hn.person(DANA), threadId);
  const letter = await w.talk("write a letter to Sam");
  assert.equal((await w.before())?.["title"], "My own name");
  await w.talk("book the harbor tour");
  const b = (await w.before())!;
  assert.match(String(b["title"]), /letter to Sam/i);
  assert.equal(b["messageId"], letter.messageId);
  assert.equal(w.hn.rows("SELECT title FROM chat_thread WHERE id = ?", threadId)[0]!["title"], "Mira", "a typed name does not come back on a later talk");
});

test("a deleted request gives a talk no name", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer", "Repairing the printer");
  markRenamed(w.hn.person(DANA), threadId);
  const { messageId } = await w.talk("the salary of Sam");
  await h["chat.delete_message"]!(w.hn.person(DANA), { threadId, messageId });
  await w.talk("book the harbor tour");
  assert.doesNotMatch(JSON.stringify(w.hn.rows("SELECT body FROM chat_message WHERE kind = 'system'")), /salary/i);
});

/** What Vyre's own lines in this chat say, as the chat reads them back. */
const linesIn = async (w: ReturnType<typeof world>, threadId: string): Promise<Loose[]> =>
  ((await h["chat.messages.list"]!(w.hn.person(DANA), { threadId }))["messages"] as Loose[]).filter((m) => m["kind"] === "system");

for (const how of ["a person renamed", "no model could name"])
  test(`in a chat ${how}, a request deleted after the next talk began takes its name off the line, and open chats hear it`, async () => {
    const w = world();
    const { threadId } = await w.talk("fix the printer");
    if (how === "a person renamed") markRenamed(w.hn.person(DANA), threadId);
    const { messageId } = await w.talk("the salary of Sam", how === "a person renamed" ? undefined : "The salary of Sam");
    await w.talk("book the harbor tour");
    assert.equal((await w.before())?.["title"], "The salary of Sam");
    const line = (await linesIn(w, threadId)).at(-1)!;
    w.hn.clear();
    await h["chat.delete_message"]!(w.hn.person(DANA), { threadId, messageId });
    assert.doesNotMatch(JSON.stringify(await w.list()), /salary/i);
    assert.equal((await linesIn(w, threadId)).at(-1)!["body"], "Fresh context");
    assert.deepEqual(w.hn.named("message.edited").map((e) => e.payload), [{ messageId: line["messageId"] ?? line["id"], threadId }]);
  });

test("a request edited after the next talk began: the line takes the new words", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer");
  markRenamed(w.hn.person(DANA), threadId);
  const { messageId } = await w.talk("the salary of Sam");
  await w.talk("book the harbor tour");
  await h["chat.edit"]!(w.hn.person(DANA), { threadId, messageId, body: "plan the summer party" });
  assert.equal((await w.before())?.["title"], "Plan the summer party");
  assert.doesNotMatch(JSON.stringify(await linesIn(w, threadId)), /salary/i);
});

for (const how of ["deleted", "edited"])
  test(`a chat named from words that were ${how} before the next talk does not leave that name`, async () => {
    const w = world();
    const { threadId, messageId } = await w.talk("the salary of Sam", "The salary of Sam");
    if (how === "deleted") await h["chat.delete_message"]!(w.hn.person(DANA), { threadId, messageId });
    else await h["chat.edit"]!(w.hn.person(DANA), { threadId, messageId, body: "plan the summer party" });
    await w.talk("book the harbor tour");
    assert.doesNotMatch(JSON.stringify(await linesIn(w, threadId)), /salary/i);
    assert.equal((await w.before())?.["title"], how === "deleted" ? undefined : "Plan the summer party");
  });

test("another message deleted, or a name a model made: the line keeps its name", async () => {
  const w = world();
  const { threadId, messageId } = await w.talk("fix the printer", "Repairing the printer");
  const tour = await w.talk("book the harbor tour", "Book the harbor tour");
  await w.talk("write to Sam");
  w.hn.clear();
  await h["chat.delete_message"]!(w.hn.person(DANA), { threadId, messageId });
  assert.deepEqual((await linesIn(w, tour.threadId)).map((l) => l["body"]), ["Fresh context. Above: Repairing the printer", "Fresh context. Above: Book the harbor tour"]);
  assert.deepEqual(w.hn.named("message.edited"), []);
});

test("one endless word is cut to the length of a chat name", async () => {
  const w = world();
  const { threadId } = await w.talk("fix the printer");
  markRenamed(w.hn.person(DANA), threadId);
  await w.talk(`read ${"x".repeat(5000)}`);
  await w.talk("book the harbor tour");
  assert.equal(String((await w.before())?.["title"]).length, 80);
});
