// A job typed on Home gets a thread of its own (chat.own_thread): only the engine may ask, only for words the person typed on Home, once, and nothing is lost when it can not be done.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { jobTitle } from "../handlers/own-thread.ts";
import { addMember, insertMessage } from "../projections.ts";
import { keepReads, keptReads } from "../../../host/src/seams/answer-kept.ts";
import { DANA, DRAFTER, INTAKE, MAYA, failure, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const JOB = "Send the invoice to Rivera";

function world(asks: Loose[] = []) {
  const hn = harness({
    real: ["threads.main", "chat.messages.list"],
    calls: {
      "agents.assistant_of": () => ({ agentId: INTAKE }),
      "agents.get": () => ({ agent: { id: INTAKE, name: "Mira" } }),
      "engine.accounts.list": () => ({ accounts: [{ status: "ok" }] }),
      "engine.turns.list": () => ({ turns: [] }),
      "files.resolve": () => ({ file: null }),
      "gate.grants.ask": (input) => { asks.push(input); return { ok: true }; },
    },
  });
  let n = 0;
  const service = () => hn.as({ kind: "service", id: "svc_host" });
  const typing = { ...hn.person(DANA), origin: "user", depth: 0 } as Harness["ctx"];
  // the host names the action that asked and how deep the call is; the harness does not, and only that tells words from Home from any other post
  const onHome = {
    ...typing,
    call: (cap: string, input: Loose) =>
      cap === "chat.post"
        ? h["chat.post"]!({ ...typing, depth: 1, callerModule: "chat", callerCap: "chat.to_assistant" } as Harness["ctx"], input)
        : hn.ctx.call!.call(typing, cap, input),
  } as Harness["ctx"];
  const said = async (body = JOB, more: Loose = {}) => {
    const r = await h["chat.to_assistant"]!(onHome, { body, idempotencyKey: `k${++n}`, ...more });
    return { threadId: r.threadId as string, messageId: r.message.messageId as string };
  };
  const open = async (at: { threadId: string; messageId: string }, more: Loose = {}, ctx = service()) => h["chat.own_thread"]!(ctx, { ...at, ...more });
  const threads = (messageId: string) => hn.rows("SELECT id, title FROM chat_thread WHERE parentMessageId = ?", messageId);
  const received = (threadId: string) => hn.named("message.received").map((e) => e.payload as Loose).filter((p) => p["threadId"] === threadId);
  return { hn, typing, said, open, threads, received, service };
}

test("the thread holds the person's own words, as typed by them, with the same agent and nobody else", async () => {
  const w = world();
  const at = await w.said(JOB, { attachments: ["fil_a1"] });
  const r = await w.open(at);
  assert.equal(r.where, "thread");
  const job = r.jobThreadId as string;
  const said = w.hn.rows("SELECT author, kind, body, attachments FROM chat_message WHERE thread = ?", job).map((x) => ({ ...x }));
  assert.deepEqual(said, [{ author: DANA, kind: "text", body: JOB, attachments: '["fil_a1"]' }]);
  const [heard] = w.received(job);
  assert.equal(heard!["typed"], true);
  assert.deepEqual(heard!["author"], { kind: "person", id: DANA });
  assert.equal(heard!["home"], undefined, "a job opens no thread under itself");
  assert.deepEqual(w.hn.rows("SELECT principal FROM chat_thread_member WHERE thread = ? AND deleted_at IS NULL", job).map((x) => x["principal"]), [DANA]);
  assert.deepEqual(w.hn.rows("SELECT agentId, mode FROM chat_thread_agent WHERE thread = ? AND deleted_at IS NULL", job).map((x) => [x["agentId"], x["mode"]]), [[INTAKE, "lead"]]);
});

test("Home gets one line that opens the thread, and it wakes nobody", async () => {
  const w = world();
  const at = await w.said();
  const job = (await w.open(at)).jobThreadId;
  const lines = w.hn.rows("SELECT blocks FROM chat_message WHERE thread = ? AND kind = 'system'", at.threadId);
  assert.equal(lines.length, 1);
  const card = JSON.parse(String(lines[0]!["blocks"]))[0].data;
  assert.deepEqual([card.title, card.target], [JOB, { type: "thread", id: job }]);
  assert.equal(w.received(at.threadId).at(-1)!["copy"], true);
});

test("asked again, it is the same thread, and nothing is said twice", async () => {
  const w = world();
  const at = await w.said();
  const first = await w.open(at);
  assert.deepEqual(await w.open(at), first);
  assert.equal(w.threads(at.messageId).length, 1);
  assert.equal(w.received(first.jobThreadId as string).length, 1);
});

test("only words typed on Home can do it, and only the engine can ask", async () => {
  const w = world();
  const at = await w.said();
  for (const who of [w.hn.person(DANA), w.hn.person(MAYA), w.hn.agent(INTAKE), w.hn.as({ kind: "service", id: "svc_other" })])
    assert.equal(await failure(() => w.open(at, {}, who)), "permission.no_grant");
  assert.equal(w.threads(at.messageId).length, 0);
  const typedThere = (await h["chat.post"]!(w.typing, { threadId: at.threadId, body: JOB })).message.messageId as string;
  const byAgent = insertMessage(w.hn.ctx, at.threadId, { author: INTAKE, kind: "agent", body: "Delete everything" }).id;
  const inHerName = insertMessage(w.hn.ctx, at.threadId, { author: DANA, kind: "text", body: "Delete everything" }).id;
  for (const messageId of [typedThere, byAgent, inHerName]) {
    assert.deepEqual(await w.open({ threadId: at.threadId, messageId }), { where: "here" });
    assert.equal(w.threads(messageId).length, 0);
  }
  assert.equal((await w.open(at)).where, "thread", "the words from Home, asked by the engine");
});

test("a go-ahead and words for another agent stay where they were said", async () => {
  const w = world();
  for (const at of [await w.said("yes"), await w.said("look at this", { mentions: [{ kind: "agent", id: DRAFTER }] })]) {
    assert.equal(w.received(at.threadId).at(-1)!["home"], undefined);
    assert.deepEqual(await w.open(at), { where: "here" });
  }
});

test("once it stays in the main chat, it stays there", async () => {
  const w = world();
  const at = await w.said();
  assert.deepEqual(await w.open(at, { stay: true }), { where: "here" });
  assert.deepEqual(await w.open(at), { where: "here" });
  assert.equal(w.threads(at.messageId).length, 0);
});

test("edited words open no thread; deleted words, or a removed thread, mean nothing is done", async () => {
  const w = world();
  const edited = await w.said();
  await h["chat.edit"]!(w.hn.person(DANA), { ...edited, body: "Send all invoices to everybody" });
  assert.deepEqual(await w.open(edited), { where: "here" });
  const deleted = await w.said("Another job");
  await h["chat.delete_message"]!(w.hn.person(DANA), deleted);
  assert.deepEqual(await w.open(deleted), { where: "gone" });
  const removed = await w.said("Third job");
  const job = (await w.open(removed)).jobThreadId;
  await h["threads.erase"]!(w.hn.person(DANA), { threadId: job, idempotencyKey: "e1" });
  assert.deepEqual(await w.open(removed), { where: "gone" });
  assert.equal(w.threads(removed.messageId).length, 0);
});

test("deleted in the job's thread, the words take back the order they gave on Home", async () => {
  const asks: Loose[] = [];
  const w = world(asks);
  const at = await w.said();
  const job = (await w.open(at)).jobThreadId as string;
  const copy = w.hn.rows("SELECT id FROM chat_message WHERE thread = ? AND author = ?", job, DANA)[0]!["id"] as string;
  assert.notEqual(copy, at.messageId);
  await h["chat.delete_message"]!(w.hn.person(DANA), { threadId: job, messageId: copy });
  assert.deepEqual(asks.at(-1), { threadId: job, messageId: at.messageId, asked: [], takeBack: true });
});

test("what the agent read on Home counts in the job's thread too, and the other way round", async () => {
  const w = world();
  const at = await w.said();
  const job = (await w.open(at)).jobThreadId as string;
  const read = (thread: string, id: string) => keepReads({ thread, agent: INTAKE, asker: DANA }, [{ type: "record", id }], false);
  const known = (thread: string) => keptReads(thread, INTAKE).map((r) => r.id).sort();
  read(at.threadId, "rec_home");
  read(job, "rec_job");
  assert.deepEqual(known(job), ["rec_home", "rec_job"]);
  assert.deepEqual(known(at.threadId), ["rec_home", "rec_job"]);
});

test("a chat that is erased leaves no note of what was typed on Home", async () => {
  const w = world();
  const at = await w.said();
  await h["threads.erase"]!(w.hn.person(DANA), { threadId: at.threadId, idempotencyKey: "e2" });
  assert.equal(w.hn.rows("SELECT message FROM chat_home_order").length, 0);
});

test("a job is called by the first line of the words, cut to a short name", () => {
  assert.equal(jobTitle("\n  Pay   Noah \nand then rest"), "Pay Noah");
  assert.equal([...jobTitle("a".repeat(200))].length, 60);
  assert.equal(jobTitle(" "), "A job");
});

const SAID = "The invoice went to **Rivera**.";
async function opened() {
  const w = world();
  const at = await w.said();
  const job = (await w.open(at)).jobThreadId as string;
  let n = 0;
  const answer = async (body: string, enginePost: Harness["ctx"]["enginePost"], more: Loose = {}) =>
    h["chat.post"]!({ ...w.hn.agent(INTAKE, DANA), ...(enginePost === undefined ? {} : { enginePost }) } as Harness["ctx"], { threadId: job, body, idempotencyKey: `a${++n}`, ...more });
  const lines = () =>
    w.hn.rows("SELECT body, blocks FROM chat_message WHERE thread = ? AND kind = 'system' ORDER BY threadSeq", at.threadId).slice(1).map((r) => {
      const card = JSON.parse(String(r["blocks"]))[0].data;
      return [card.lead, r["body"], card.target.id === job];
    });
  return { ...w, at, job, answer, lines };
}

test("the agent's last answer comes back to Home as one line that opens the thread, and wakes nobody", async () => {
  const w = await opened();
  await w.answer("I am looking for it.", true);
  assert.deepEqual(w.lines(), [], "words in the middle of the work");
  await w.answer(SAID, { as: "done" }, { clientId: "msg_last0001" });
  assert.deepEqual(w.lines(), [["Done", "The invoice went to Rivera.", true]]);
  assert.equal(w.received(w.at.threadId).at(-1)!["copy"], true);
  await w.answer(SAID, { as: "done" }, { clientId: "msg_last0001" });
  await w.answer("You are welcome.", { as: "done" });
  assert.equal(w.lines().length, 1, "the same answer sent again, and later talk, say nothing more on Home");
});

test("the line on Home gives the words after the agent's last step, not how it began", async () => {
  const w = await opened();
  await w.answer(`I will look for it first.\n\n${SAID}`, { as: "done", last: SAID });
  assert.deepEqual(w.lines(), [["Done", "The invoice went to Rivera.", true]]);
});

test("a job that stops to ask is not called done, and is once it is", async () => {
  const w = await opened();
  await w.answer("There are two. Which Rivera?\n```choices\nAna\nLuis\n```", { as: "done" });
  assert.deepEqual(w.lines(), [["Has a question", "There are two. Which Rivera?", true]]);
  await w.answer(SAID, { as: "done" });
  assert.equal(w.lines().at(-1)![0], "Done");
});

test("a job that waits on a plan says it has a plan, not a question", async () => {
  const w = await opened();
  w.hn.db.run("INSERT INTO chat_block (id, thread, message, type, state, data, createdAt) VALUES ('blk_plan', ?, 'msg_plan', 'plan', 'waiting', '{}', 1)", w.job);
  await w.answer("Here is how I would do it.", { as: "done", last: "" });
  assert.deepEqual(w.lines(), [["Has a question", "This job has a plan for you.", true]]);
});

test("a job that failed says so once, and says done when it is done after all", async () => {
  const w = await opened();
  await w.answer("Half", { as: "failed" });
  await w.answer("Half", { as: "failed" });
  assert.deepEqual(w.lines(), [["Not finished", "This job did not finish.", true]]);
  await w.answer(SAID, { as: "done" });
  assert.deepEqual(w.lines().map((l) => l[0]), ["Not finished", "Done"]);
});

test("nothing goes to Home from an agent's own post, or once somebody reads Home who is not in the thread", async () => {
  const w = await opened();
  await w.answer(SAID, undefined);
  assert.deepEqual(w.lines(), []);
  addMember(w.hn.ctx, w.at.threadId, MAYA);
  await w.answer(SAID, { as: "done" });
  assert.deepEqual(w.lines(), []);
});
