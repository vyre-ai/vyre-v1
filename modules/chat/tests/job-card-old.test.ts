// Job cards saved before the words moved into data.words are rewritten once, so a colleague reads the plain line only and the asker still reads everything; a fork keeps who asked.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { g24dHandlers } from "../handlers/g24d.ts";
import { g27Handlers } from "../handlers/g27.ts";
import { insertMessage } from "../projections.ts";
import { ensureTitleState } from "../handlers/title-state.ts";
import { DANA, DRAFTER, INTAKE, MAYA, TRACE, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

type Fn = (ctx: Harness["ctx"], input: unknown) => Promise<Loose>;
const base = handlers as unknown as Record<string, Fn>;
const helpers = g24dHandlers as unknown as Record<string, Fn>;
const g = g27Handlers as unknown as Record<string, Fn>;
let n = 0;
const key = () => `jco-${++n}`;

const block = (type: string, data: Record<string, unknown>) => [{ type, v: 1, id: `blk_${++n}`, data, state: "done", traceId: TRACE }];

async function room(hn: Harness): Promise<string> {
  const made = await base["channels.create"]!(hn.ctx, { name: "jobs", visibility: "invite", memberIds: [MAYA], agentIds: [INTAKE], idempotencyKey: key() });
  return made.channel.mainThreadId as string;
}

/** A helper card as it was saved before: the words in the body, no data.words, nobody recorded as asking. */
async function oldHelper(hn: Harness, threadId: string, title: string): Promise<string> {
  const h = await helpers["chat.helper.start"]!(hn.agent(), { threadId, agentId: DRAFTER, model: "claude-haiku-4-5", provider: "anthropic", effort: "low", title, instruction: "Do it." });
  const helperThreadId = h.helper.threadId as string;
  const row = hn.raw.all("SELECT id, blocks FROM chat_message WHERE thread = ? AND blocks LIKE ?", threadId, `%${title}%`)[0] as Loose;
  const blocks = JSON.parse(row.blocks);
  delete blocks[0].data.words;
  blocks[0].data.title = title;
  hn.raw.run("UPDATE chat_message SET body = ?, blocks = ?, askedBy = NULL WHERE id = ?", `Started a helper: ${title}`, JSON.stringify(blocks), row.id);
  return helperThreadId;
}

/** The same database after a restart: the repair runs once per daemon database. */
const restart = (hn: Harness) => harness({ raw: { all: (s, ...a) => hn.raw.all(s, ...a), run: (s, ...a) => hn.raw.run(s, ...a) } });

const read = async (hn: Harness, who: string, threadId: string): Promise<Loose[]> =>
  (await base["chat.messages.list"]!(hn.person(who), { threadId, limit: 100 })).messages;
const seen = (ms: Loose[]) => JSON.stringify(ms.map((m) => [m.body, m.blocks]));

async function seed() {
  const hn = harness();
  const t = await room(hn);
  const helperThreadId = await oldHelper(hn, t, "SECRETTITLE");
  insertMessage(hn.ctx, t, { author: INTAKE, kind: "agent", body: "SECRETRESULT there are 12.", blocks: block("helper", { threadId: helperThreadId, parentThreadId: t, title: "SECRETTITLE", status: "done", agentId: DRAFTER, path: [] }) });
  // a teammate's card, its thread asked only by Dana
  insertMessage(hn.ctx, t, { author: INTAKE, kind: "agent", body: "SECRETCREW counted them.", blocks: block("crew_result", { jobId: "job_1", threadId: helperThreadId, agentId: DRAFTER, name: "Drafter", title: "SECRETCREW", state: "done", text: "SECRETCREW counted them.", files: [] }) });
  // a card whose job cannot be traced to a person
  insertMessage(hn.ctx, t, { author: INTAKE, kind: "agent", body: "SECRETLOST words", blocks: block("helper", { threadId: "thr_gone", title: "SECRETLOST", status: "failed" }) });
  insertMessage(hn.ctx, t, { author: INTAKE, kind: "agent", body: "A helper's job is done.", askedBy: DANA, blocks: block("helper", { threadId: helperThreadId, parentThreadId: t, title: "NEWCARD", status: "done", words: "NEWCARD words" }) });
  return { hn: restart(hn), t };
}

test("old job cards: the colleague reads plain lines only, the asker reads the words, and nobody reads an untraceable one", async () => {
  const { hn, t } = await seed();
  const maya = await read(hn, MAYA, t);
  assert.doesNotMatch(seen(maya), /SECRET|NEWCARD/);
  assert.deepEqual(maya.map((m) => m.body), ["Started a helper.", "A helper's job is done.", "A teammate's job is done.", "A helper's job failed.", "A helper's job is done."]);
  const dana = await read(hn, DANA, t);
  assert.deepEqual(dana.map((m) => m.body), ["Started a helper: SECRETTITLE", "SECRETRESULT there are 12.", "SECRETCREW counted them.", "A helper's job failed.", "NEWCARD words"]);
  assert.equal(dana[0].blocks[0].data.title, "SECRETTITLE");
});

test("old job cards: a colleague's search finds nothing of the words, and a second start changes nothing", async () => {
  const { hn, t } = await seed();
  await read(hn, MAYA, t);
  assert.deepEqual((await g["chat.search"]!(hn.person(MAYA), { q: "SECRET" })).hits, []);
  const rows = () => JSON.stringify(hn.raw.all("SELECT * FROM chat_message ORDER BY thread, threadSeq"));
  const once = rows();
  await read(restart(hn), MAYA, t);
  assert.equal(rows(), once);
});

test("a fork by the asker keeps their job words readable, in new cards and repaired ones", async () => {
  const { hn, t } = await seed();
  await read(hn, DANA, t);
  const out = await g["chat.fork"]!(hn.ctx, { threadId: t, idempotencyKey: key() });
  const copy = await read(hn, DANA, out.thread.threadId);
  assert.match(seen(copy), /SECRETTITLE/);
  assert.match(seen(copy), /SECRETRESULT/);
  assert.match(seen(copy), /NEWCARD words/);
  assert.doesNotMatch(seen(copy), /SECRETLOST/);
});

test("a fork by a colleague gains them nothing", async () => {
  const { hn, t } = await seed();
  await read(hn, MAYA, t);
  const out = await g["chat.fork"]!(hn.person(MAYA), { threadId: t, idempotencyKey: key() });
  assert.doesNotMatch(seen(await read(hn, MAYA, out.thread.threadId)), /SECRET|NEWCARD/);
});

test("an automatic chat name made from a job is taken off, a typed one stays", async () => {
  for (const [source, after] of [["auto", null], ["user", "SECRETTITLE plan"]] as const) {
    const hn = harness();
    const t = await room(hn);
    await oldHelper(hn, t, "SECRETTITLE");
    hn.raw.run("UPDATE chat_message SET author = ? WHERE thread = ?", DANA, t);
    ensureTitleState(hn.ctx.db);
    hn.raw.run("UPDATE chat_thread SET title = 'SECRETTITLE plan' WHERE id = ?", t);
    hn.raw.run('INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, ?, 0, 0, 1)', t, source);
    await read(restart(hn), MAYA, t);
    assert.equal((hn.raw.all("SELECT title FROM chat_thread WHERE id = ?", t)[0] as Loose).title, after, source);
  }
});

/** A chat whose stored name is `title`, recorded as made automatically (`remade`: a second time) or not recorded at all. */
function named(hn: Harness, threadId: string, title: string, remade?: 0 | 1): void {
  ensureTitleState(hn.ctx.db);
  hn.raw.run("UPDATE chat_thread SET title = ? WHERE id = ?", title, threadId);
  if (remade !== undefined) hn.raw.run('INSERT INTO "chat_title_state" ("thread", "source", "thin", "remade", "at") VALUES (?, \'auto\', 0, ?, 1)', threadId, remade);
}
const nameSeen = async (hn: Harness, who: string, threadId: string): Promise<unknown> => (await base["threads.get"]!(hn.person(who), { threadId })).thread.title;

test("a copy of a chat that was named for a job loses that name too, in its own name and its first line", async () => {
  const hn = harness();
  const t = await room(hn);
  await oldHelper(hn, t, "SECRETTITLE");
  hn.raw.run("UPDATE chat_message SET author = ? WHERE thread = ?", DANA, t);
  named(hn, t, "SECRETTITLE plan", 0);
  const fork = async (title?: string): Promise<string> => (await g["chat.fork"]!(hn.person(MAYA), { threadId: t, ...(title ? { title } : {}), idempotencyKey: key() })).thread.threadId as string;
  const copies = [await fork("SECRETTITLE plan"), await fork(), await fork("My own name")];
  assert.equal(await nameSeen(hn, MAYA, copies[1]!), "Fork of SECRETTITLE plan");
  const after = restart(hn);
  await read(after, MAYA, t);
  for (const copy of copies) {
    assert.doesNotMatch(String(await nameSeen(after, MAYA, copy)), /SECRET/);
    assert.doesNotMatch(JSON.stringify(await read(after, MAYA, copy)), /SECRET/);
  }
  assert.equal(await nameSeen(after, MAYA, copies[2]!), "My own name");
});

test("a chat name that is the card's own line is taken off, also with no record of how it was made", async () => {
  const hn = harness();
  const t = await room(hn);
  await oldHelper(hn, t, "SECRETTITLE");
  named(hn, t, "Started a helper: SECRETTITLE");
  const after = restart(hn);
  await read(after, MAYA, t);
  assert.doesNotMatch(String(await nameSeen(after, MAYA, t)), /SECRET/);
});

test("a name made a second time, from the job line after a thin request, is taken off", async () => {
  const hn = harness();
  const t = await room(hn);
  insertMessage(hn.ctx, t, { author: DANA, kind: "text", body: "help me", blocks: [] });
  await oldHelper(hn, t, "SECRETTITLE");
  hn.raw.run("UPDATE chat_message SET author = ? WHERE thread = ?", DANA, t);
  named(hn, t, "SECRETTITLE plan", 1);
  const after = restart(hn);
  await read(after, MAYA, t);
  assert.doesNotMatch(String(await nameSeen(after, MAYA, t)), /SECRET/);
});

/** An old chat named for a job, and a way to copy it or a copy of it. */
async function namedChat(): Promise<{ hn: Harness; t: string; fork(from: string, title?: string): Promise<string> }> {
  const hn = harness();
  const t = await room(hn);
  await oldHelper(hn, t, "SECRETTITLE");
  hn.raw.run("UPDATE chat_message SET author = ? WHERE thread = ?", DANA, t);
  named(hn, t, "SECRETTITLE plan", 0);
  const fork = async (from: string, title?: string): Promise<string> => (await g["chat.fork"]!(hn.person(MAYA), { threadId: from, ...(title ? { title } : {}), idempotencyKey: key() })).thread.threadId as string;
  return { hn, t, fork };
}
async function assertNoJobWords(hn: Harness, threads: string[]): Promise<void> {
  const after = restart(hn);
  for (const id of threads) {
    assert.doesNotMatch(String(await nameSeen(after, MAYA, id)), /SECRET/);
    assert.doesNotMatch(JSON.stringify(await read(after, MAYA, id)), /SECRET/);
  }
}

test("a copy loses the old name also when the first chat has another name by now", async () => {
  for (const [name, source] of [["Wages", "user"], ["Lease dates", "auto"]] as const) {
    const { hn, t, fork } = await namedChat();
    const copy = await fork(t);
    hn.raw.run("UPDATE chat_thread SET title = ? WHERE id = ?", name, t);
    hn.raw.run(`UPDATE "chat_title_state" SET "source" = ?, "remade" = 1 WHERE "thread" = ?`, source, t);
    await assertNoJobWords(hn, [t, copy]);
  }
});

test("a copy of a copy loses the old name, also when the first copy has a name of its own", async () => {
  for (const title of [undefined, "Mine"]) {
    const { hn, t, fork } = await namedChat();
    const one = await fork(t, title);
    const two = await fork(one);
    await assertNoJobWords(hn, [t, one, two]);
    if (title) assert.equal(await nameSeen(restart(hn), MAYA, one), title);
  }
});

test("a copy keeps a name a person typed on the chat it came from", async () => {
  const hn = harness();
  const t = await room(hn);
  await oldHelper(hn, t, "SECRETTITLE");
  named(hn, t, "Wages", 0);
  hn.raw.run(`UPDATE "chat_title_state" SET "source" = \x27user\x27 WHERE "thread" = ?`, t);
  const copy = (await g["chat.fork"]!(hn.person(MAYA), { threadId: t, idempotencyKey: key() })).thread.threadId as string;
  const after = restart(hn);
  await read(after, MAYA, t);
  assert.equal(await nameSeen(after, MAYA, copy), "Fork of Wages");
  assert.match(JSON.stringify(await read(after, MAYA, copy)), /Forked from \\"Wages\\"/);
});

/** namedChat with a line said before the job, and a copy that stops at that line, so it holds no card. */
async function beforeTheJob(): Promise<{ hn: Harness; t: string; one: string; fork(from: string): Promise<string> }> {
  const hn = harness();
  const t = await room(hn);
  await base["chat.post"]!(hn.person(MAYA), { threadId: t, body: "hi", idempotencyKey: key() });
  const hi = (hn.raw.all("SELECT id FROM chat_message WHERE thread = ? AND body = 'hi'", t)[0] as Loose).id as string;
  await oldHelper(hn, t, "SECRETTITLE");
  hn.raw.run("UPDATE chat_message SET author = ? WHERE thread = ?", DANA, t);
  named(hn, t, "SECRETTITLE plan", 0);
  const fork = async (from: string): Promise<string> => (await g["chat.fork"]!(hn.person(MAYA), { threadId: from, idempotencyKey: key() })).thread.threadId as string;
  const one = (await g["chat.fork"]!(hn.person(MAYA), { threadId: t, messageId: hi, idempotencyKey: key() })).thread.threadId as string;
  assert.doesNotMatch(JSON.stringify(hn.raw.all("SELECT blocks FROM chat_message WHERE thread = ?", one)), /"type":"helper"/, "the copy must stop before the job card");
  return { hn, t, one, fork };
}
/** The job card leaves its chat for another one, as a fold does it. */
function moveCard(hn: Harness, from: string, to: string): void {
  hn.raw.run("UPDATE chat_message SET threadSeq = threadSeq + 1000, movedFrom = thread, thread = ? WHERE thread = ?", to, from);
}

test("a copy up to a line before the job, and a copy of it, lose the old name", async () => {
  const { hn, t, one, fork } = await beforeTheJob();
  await assertNoJobWords(hn, [t, one, await fork(one)]);
});

test("chapter titles the machine wrote in a copy with no card are made again", async () => {
  const { hn, one } = await beforeTheJob();
  hn.raw.run(`CREATE TABLE IF NOT EXISTS "chat_chapter" ("thread" TEXT NOT NULL, "startSeq" INTEGER NOT NULL, "title" TEXT NOT NULL, "summary" TEXT NOT NULL, "writer" TEXT NOT NULL, "at" INTEGER NOT NULL, PRIMARY KEY ("thread", "startSeq"))`);
  for (const [seq, writer] of [[1, "model"], [2, "person"]] as const) hn.raw.run("INSERT INTO chat_chapter VALUES (?, ?, ?, '', ?, 1)", one, seq, `${writer} title`, writer);
  await read(restart(hn), MAYA, one);
  assert.deepEqual(hn.raw.all("SELECT title FROM chat_chapter WHERE thread = ?", one).map((r) => (r as Loose).title), ["person title"]);
});

test("a chat whose job card was moved to another chat loses the old name, and so does an earlier copy of it", async () => {
  const { hn, t, one } = await beforeTheJob();
  // a made-up chat: any call on hn would run the repair before the card has moved
  moveCard(hn, t, "thr_elsewhere");
  const after = restart(hn);
  await read(after, MAYA, one);
  for (const id of [t, one]) assert.doesNotMatch(String((hn.raw.all("SELECT title FROM chat_thread WHERE id = ?", id)[0] as Loose).title), /SECRET/, id === t ? "the first chat" : "the copy");
  assert.doesNotMatch(JSON.stringify(await read(after, MAYA, one)), /SECRET/);
});

test("a copy keeps a name a person typed on the copy itself", async () => {
  const { hn, one } = await beforeTheJob();
  named(hn, one, "Fork of SECRETTITLE plan", 0);
  hn.raw.run(`UPDATE "chat_title_state" SET "source" = \x27user\x27 WHERE "thread" = ?`, one);
  const after = restart(hn);
  await read(after, MAYA, one);
  assert.equal(await nameSeen(after, MAYA, one), "Fork of SECRETTITLE plan");
});
