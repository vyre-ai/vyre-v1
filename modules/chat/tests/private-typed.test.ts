// chat.messages.private_typed: the Forum compares a post with what its person typed in every chat that is not open to more people.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { DANA, INTAKE, MAYA, codeOf, contractErrors, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

type Fn = (ctx: Harness["ctx"], input: unknown) => Promise<Loose>;
const h = handlers as unknown as Record<string, Fn>;

test("what the person typed in every private chat, oldest first, and nothing from a channel, another person or an agent; only the Forum may ask", async () => {
  const hn = harness();
  let n = 0;
  const post = async (ctx: Harness["ctx"], threadId: string, body: string) => {
    hn.advance(1);
    return (await h["chat.post"]!(ctx, { threadId, body, idempotencyKey: `pt${n++}` })) as Loose;
  };
  const start = async (): Promise<string> => (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `s${n++}` })).thread.threadId;
  const [one, two] = [await start(), await start()];
  await post(hn.ctx, one, "first private line");
  await post(hn.agent(INTAKE), two, "written by the agent");
  await post(hn.ctx, two, "second private line");
  const channel = (await h["channels.create"]!(hn.ctx, { name: "general", visibility: "public", idempotencyKey: "c1" })) as Loose;
  const main = channel.channel.mainThreadId as string;
  const said = await post(hn.ctx, main, "said in the channel");
  const under = (await h["chat.thread"]!(hn.ctx, { threadId: main, messageId: said.message.messageId, idempotencyKey: "u1" })).thread.threadId as string;
  await post(hn.ctx, under, "said under the channel line");

  const forum = { ...hn.ctx, callerModule: "forum" } as Harness["ctx"];
  // posting from an open chat the person typed in: that line is what they asked for, and nothing private is left out
  const out = await h["chat.messages.private_typed"]!(forum, { threadId: main });
  assert.deepEqual(out.lines, [{ threadId: one, text: "first private line" }, { threadId: two, text: "second private line" }]);
  // posting from a private chat: the newest line of that chat is left out, not the newest of another
  assert.deepEqual((await h["chat.messages.private_typed"]!(forum, { threadId: one })).lines, [{ threadId: two, text: "second private line" }]);
  // posting from a chat they typed nothing in, that no chat of theirs started: nothing is left out
  await post(hn.ctx, two, "third private line");
  assert.equal((await h["chat.messages.private_typed"]!(forum, { threadId: "thr_nothingtypedhere" })).lines.length, 3);
  assert.equal((await h["chat.messages.private_typed"]!(forum, {})).lines.length, 3, "a post from nowhere in particular repeats nothing");
  assert.deepEqual(contractErrors("chat.messages.private_typed", "out", out), []);
  assert.deepEqual((await h["chat.messages.private_typed"]!({ ...hn.person(MAYA), callerModule: "forum" } as Harness["ctx"], {})).lines, []);
  for (const who of [hn.ctx, hn.agent(INTAKE, DANA), { ...hn.ctx, callerModule: "chat" } as Harness["ctx"]])
    await assert.rejects(h["chat.messages.private_typed"]!(who, {}), (e) => codeOf(e) === "permission.no_grant");
});

test("words the person edits away, and words in a channel only invited people can open, stay private", async () => {
  const hn = harness();
  let n = 0;
  const post = async (threadId: string, body: string) => {
    hn.advance(1);
    return (await h["chat.post"]!(hn.ctx, { threadId, body, idempotencyKey: `pe${n++}` })) as Loose;
  };
  const chat = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "se" })).thread.threadId as string;
  const secret = await post(chat, "the old secret");
  hn.advance(1);
  await h["chat.edit"]!(hn.ctx, { threadId: chat, messageId: secret.message.messageId, body: "Never mind." });
  const closed = (await h["channels.create"]!(hn.ctx, { name: "board", visibility: "invite", idempotencyKey: "c2" })) as Loose;
  await post(closed.channel.mainThreadId as string, "said behind the invite");
  const open = (await h["channels.create"]!(hn.ctx, { name: "general", visibility: "public", idempotencyKey: "c3" })) as Loose;
  await post(open.channel.mainThreadId as string, "tell the team");

  const out = await h["chat.messages.private_typed"]!({ ...hn.ctx, callerModule: "forum" } as Harness["ctx"], {});
  assert.deepEqual(out.lines.map((l: Loose) => l.text), ["the old secret", "Never mind.", "said behind the invite"]);
});

test("a chat its project opens to the whole team is private once somebody closed the project, and when that can not be looked up", async () => {
  const hn = harness();
  const chat = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "sp" })).thread.threadId as string;
  await h["chat.post"]!(hn.ctx, { threadId: chat, body: "typed in the project", idempotencyKey: "pp" });
  hn.ctx.db.run("UPDATE chat_thread SET projectId = ?, reach = ? WHERE id = ?", "prj_1", "project", chat);
  const open = (await h["channels.create"]!(hn.ctx, { name: "general", visibility: "public", idempotencyKey: "cp" })) as Loose;
  hn.advance(1);
  await h["chat.post"]!(hn.ctx, { threadId: open.channel.mainThreadId as string, body: "tell the team", idempotencyKey: "rp" });

  const read = async (audience: string | null, recordId: string | null = "rec_1"): Promise<number> => {
    const call = async (cap: string, input: unknown): Promise<unknown> => {
      if (cap !== "projects.get" && cap !== "access.shares_of") return hn.ctx.call!(cap, input);
      if (audience === null) throw new Error("not to be had");
      return cap === "projects.get" ? { project: recordId === null ? {} : { recordId } } : { audience };
    };
    return (await h["chat.messages.private_typed"]!({ ...hn.ctx, call, callerModule: "forum" } as Harness["ctx"], {})).lines.length;
  };
  assert.equal(await read("space"), 0);
  assert.equal(await read("added"), 1);
  assert.equal(await read(null), 1);
  assert.equal(await read("space", null), 1, "a project with no record can not be looked up");
});

for (const [name, remove] of [
  ["erasing the chat", (hn: Harness, chat: string) => h["threads.erase"]!(hn.ctx, { threadId: chat, idempotencyKey: "er" })],
  ["the retention purge", (hn: Harness) => h["chat.transcript.purge"]!({ ...hn.ctx, principal: { kind: "system" } } as unknown as Harness["ctx"], { before: Number.MAX_SAFE_INTEGER })],
] as const) {
  test(`${name} also removes the words a message had before it was edited`, async () => {
    // an erase also asks Files for the chat transcript file: there is none here
    const hn = harness({ calls: { "files.resolve": () => { throw Object.assign(new Error("gone"), { error: { code: "validation.not_found" } }); } } });
    const chat = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: "sr" })).thread.threadId as string;
    const said = (await h["chat.post"]!(hn.ctx, { threadId: chat, body: "the old secret", idempotencyKey: "pr" })) as Loose;
    await h["chat.edit"]!(hn.ctx, { threadId: chat, messageId: said.message.messageId, body: "Never mind." });
    const left = () => hn.ctx.db.all("SELECT body FROM chat_message_past").length;
    assert.equal(left(), 1);
    await remove(hn, chat);
    assert.equal(left(), 0);
  });
}

test("a helper may repeat only what was asked in the chat it was started from, never what was typed last somewhere else", async () => {
  const hn = harness();
  let n = 0;
  const post = async (threadId: string, body: string) => {
    hn.advance(1);
    return (await h["chat.post"]!(hn.ctx, { threadId, body, idempotencyKey: `ph${n++}` })) as Loose;
  };
  const start = async (): Promise<string> => (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE], idempotencyKey: `sh${n++}` })).thread.threadId;
  const [asked, elsewhere] = [await start(), await start()];
  await post(asked, "let a helper post the plan");
  const helper = (await h["chat.helper.start"]!(hn.agent(INTAKE), { threadId: asked, title: "Post the plan", instruction: "Post it.", idempotencyKey: "hh" })).helper.threadId as string;
  await post(elsewhere, "the secret, keep it to yourself");

  const forum = { ...hn.ctx, callerModule: "forum" } as Harness["ctx"];
  const read = async (threadId: string) => (await h["chat.messages.private_typed"]!(forum, { threadId })).lines.map((l: Loose) => l.text);
  assert.deepEqual(await read(helper), ["the secret, keep it to yourself"]);
  // a chat started from that helper still goes back to the same request
  hn.ctx.db.run("INSERT INTO chat_level_from (thread, origin, own) VALUES (?, ?, 1)", "thr_further", helper);
  assert.deepEqual(await read("thr_further"), ["the secret, keep it to yourself"]);
});
