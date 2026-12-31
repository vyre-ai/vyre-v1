// A message from Home starts a new talk, unless it answers the question Home showed above its box (team/v1/think/home.md).
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { insertMessage } from "../projections.ts";
import { isLine } from "../handlers/fresh-context.ts";
import { DANA, INTAKE, MAYA, contractErrors, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const LATER = 5 * 60_000;

function world() {
  const hn = harness({
    real: ["chat.post", "threads.main"],
    calls: {
      "agents.assistant_of": (i) => ({ agentId: i["personId"] === DANA ? INTAKE : "agt_none" }),
      "agents.get": () => ({ agent: { id: INTAKE, name: "Mira" } }),
      "engine.accounts.list": () => ({ accounts: [{ status: "ok" }] }),
      "files.resolve": () => ({ file: null }),
    },
  });
  let n = 0;
  const say = (body: string, more: Loose = {}) => h["chat.to_assistant"]!(hn.person(DANA), { body, idempotencyKey: `k${++n}`, ...more });
  const answer = (threadId: string, body: string) => insertMessage(hn.ctx, threadId, { author: INTAKE, kind: "agent", body });
  const shown = async (who = DANA) => (await h["chat.home_question"]!(hn.person(who), {})).question;
  const lines = () => hn.rows("SELECT body FROM chat_message ORDER BY threadSeq").filter((r) => isLine(String(r["body"]))).length;
  /** One talk that ends on the agent asking, some time ago. */
  const asking = async (text = "I read your mail.\n\nThere are two. **Shall I start with Ana?**") => {
    const { threadId } = await say("help me with my customers");
    answer(threadId, text);
    hn.advance(LATER);
    return threadId as string;
  };
  return { hn, say, answer, shown, lines, asking };
}

test("Home is told the question the talk ends on, in one plain sentence", async () => {
  const w = world();
  const threadId = await w.asking();
  const q = await w.shown();
  assert.deepEqual([q.text, q.agentName, typeof q.messageId], ["Shall I start with Ana?", "Mira", "string"]);
  assert.deepEqual(contractErrors("chat.home_question", "out", { question: q }), []);
  w.answer(threadId, "Never mind, I did it.");
  assert.equal(await w.shown(), undefined, "a talk that ends on no question shows none");
});

test("before anything was said there is no question and looking makes no chat; an agent cannot ask", async () => {
  const w = world();
  assert.equal(await w.shown(), undefined);
  assert.equal(w.hn.named("thread.started").length, 0);
  const no = await failure(() => h["chat.home_question"]!(w.hn.as({ kind: "agent", id: INTAKE }), {}));
  assert.equal(no, "validation.precondition_failed");
});

test("another person is never shown it", async () => {
  const w = world();
  await w.asking();
  assert.equal(await w.shown(MAYA), undefined);
});

test("sent with the shown question, the words answer it in the same talk", async () => {
  const w = world();
  await w.asking();
  const q = await w.shown();
  const out = await w.say("yes, Ana first", { answering: q.messageId });
  assert.equal(out.sent, true);
  assert.equal(w.lines(), 0);
});

test("sent without it (Start something new), a new talk starts", async () => {
  const w = world();
  await w.asking();
  await w.say("what is the weather");
  assert.equal(w.lines(), 1);
});

test("a question the talk has moved past no longer holds the words", async () => {
  const w = world();
  const threadId = await w.asking();
  const q = await w.shown();
  w.answer(threadId, "I did it myself.");
  w.hn.advance(LATER);
  await w.say("yes", { answering: q.messageId });
  assert.equal(w.lines(), 1);
});

test("two messages within a minute stay together, even with an answer between them", async () => {
  const w = world();
  const { threadId } = await w.say("plan my week");
  w.answer(threadId, "Done.");
  w.hn.advance(20_000);
  await w.say("and next week");
  assert.equal(w.lines(), 0);
});

test("a greeting from the agent to somebody who never wrote is not cut off", async () => {
  const w = world();
  const { thread } = await h["threads.main"]!(w.hn.person(DANA), { agentId: INTAKE, idempotencyKey: "m" });
  w.answer(thread.threadId, "Hello, I am Mira.");
  w.hn.advance(LATER);
  await w.say("hi");
  assert.equal(w.lines(), 0);
});

test("put away within a minute of my own message, a question still gets a new talk", async () => {
  const w = world();
  const { threadId } = await w.say("plan my week");
  w.answer(threadId, "Which week?");
  w.hn.advance(20_000);
  await w.say("what is the weather");
  assert.equal(w.lines(), 1);
});
