// threads.list_with_state withSaid: the one line of a thread's own words the server's engine may be given for its owner's main chat (thread-said.ts). One test for each of guard's conditions.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { noteRead } from "../../../host/src/seams/answer-reads.ts";
import { ensurePrivate } from "../handlers/private-store.ts";
import { addAgent, addMember, insertMessage, insertThread, ensure } from "../projections.ts";
import { DANA, INTAKE, LEO, harness } from "../fixtures/harness.ts";
import type { ChatCtx } from "../projections.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: Loose) => Promise<Loose>>;
const WORDS = "We go with the blue lamp.";

function world(calls: Record<string, (i: Loose) => unknown> = {}) {
  const hn = harness({
    calls: {
      "access.principals.get": (i) => ({ principal: { name: "Someone", status: "active", id: (i["principal"] as { id: string }).id } }),
      "engine.turns.list": () => ({ turns: [] }),
      "engine.live_turns": () => ({ turns: [] }),
      ...calls,
    },
  });
  ensure(hn.db);
  const own = (o: { kind?: "chat" | "thread"; parent?: string; people?: string[]; reach?: "people" } = {}) => {
    const t = insertThread(hn.ctx, {
      kind: o.kind ?? "chat",
      title: "Lamps",
      starter: DANA,
      listed: true,
      reach: o.reach ?? "people",
      ...(o.parent ? { parentThreadId: o.parent } : {}),
    });
    addMember(hn.ctx, t.id, DANA, "owner");
    for (const p of o.people ?? []) addMember(hn.ctx, t.id, p);
    addAgent(hn.ctx, t.id, { agentId: INTAKE, mode: "lead", addedBy: DANA });
    return t;
  };
  const main = own();
  const t = own({ parent: main.id });
  const say = (author: string, body: string, thread = t.id) =>
    insertMessage(hn.ctx, thread, { author, kind: author.startsWith("agt_") ? "agent" : "text", body });
  say(DANA, "Which lamp?");
  const reply = say(INTAKE, WORDS);
  const engine = { ...hn.ctx, origin: "engine" } as ChatCtx;
  const said = async (ctx: ChatCtx = engine, extra: Loose = { withSaid: true }) => {
    const r = await h["threads.list_with_state"]!(ctx, { parentThreadId: main.id, state: "all", ...extra });
    return (r.threads as Loose[]).find((x) => x.threadId === t.id)?.said as string | undefined;
  };
  return { hn, main, t, own, say, reply, engine, said };
}

test("the engine is given the agent's last reply of a thread that is the person's own, and what came out once it is done", async () => {
  const w = world();
  assert.equal(await w.said(), WORDS);
  await h["threads.close"]!(w.hn.ctx, { threadId: w.t.id, result: "Blue lamp chosen" });
  assert.equal(await w.said(), "Blue lamp chosen");
});

test("nobody but the server's engine is given words, and only when it asks", async () => {
  const w = world();
  assert.equal(await w.said(w.hn.ctx), undefined, "the person's own call");
  assert.equal(await w.said({ ...w.engine, depth: 1 } as ChatCtx), undefined, "a module calling on");
  assert.equal(await w.said({ ...w.engine, actingFor: DANA, principal: { kind: "agent", id: INTAKE } } as ChatCtx), undefined, "an agent's own call");
  assert.equal(await w.said(w.engine, {}), undefined, "not asked for");
});

test("condition 1: a main chat that anyone else is or was in gets no words", async () => {
  const w = world();
  addMember(w.hn.ctx, w.main.id, LEO);
  assert.equal(await w.said(), undefined);
});

test("condition 2: a thread the person may not open is not listed at all, so nothing of it is read", async () => {
  const w = world();
  const theirs = insertThread(w.hn.ctx, { kind: "chat", title: "Theirs", starter: LEO, listed: true, projectId: "prj_alpha", reach: "people", parentThreadId: w.main.id });
  addMember(w.hn.ctx, theirs.id, LEO, "owner");
  addAgent(w.hn.ctx, theirs.id, { agentId: INTAKE, mode: "lead", addedBy: LEO });
  w.say(INTAKE, "For Leo only", theirs.id);
  const r = await h["threads.list_with_state"]!(w.engine, { parentThreadId: w.main.id, state: "all", withSaid: true });
  assert.deepEqual((r.threads as Loose[]).map((x) => x.threadId), [w.t.id]);
  assert.doesNotMatch(JSON.stringify(r), /For Leo only/);
});

test("condition 3: a thread anyone else was ever in gives no words, a member or only a message", async () => {
  const member = world();
  addMember(member.hn.ctx, member.t.id, LEO);
  assert.equal(await member.said(), undefined, "another member");
  const spoke = world();
  spoke.say(LEO, "I was here");
  spoke.say(INTAKE, "Noted.");
  assert.equal(await spoke.said(), undefined, "a message by someone who is no member now");
  const agent = world();
  addAgent(agent.hn.ctx, agent.t.id, { agentId: "agt_other", mode: "listen", addedBy: DANA });
  assert.equal(await agent.said(), undefined, "a second agent");
});

test("condition 4: an outside mark on the thread or on the message quoted holds the words back, and so does not being able to ask", async () => {
  for (const marked of ["thread", "message"]) {
    const w = world({ "gate.text.outside": () => ({ outside: [marked === "thread" ? w.t.id : w.reply.id] }) });
    assert.equal(await w.said(), undefined, marked);
    assert.ok(w.hn.callLog.some((c) => c.cap === "gate.text.outside" && (c.input["ids"] as string[]).includes(w.t.id) && (c.input["ids"] as string[]).includes(w.reply.id)));
  }
  const down = world({
    "gate.text.outside": () => {
      throw new Error("gate is not there");
    },
  });
  assert.equal(await down.said(), undefined);
});

test("condition 4: a thread that a helper, another agent or another chat brought words into gives none", async () => {
  const under = world();
  under.own({ kind: "thread", parent: under.t.id });
  assert.equal(await under.said(), undefined, "a thread under it");
  const block = (w: ReturnType<typeof world>, message: string, type: string) =>
    w.hn.db.run("UPDATE chat_message SET blocks = ? WHERE id = ?", JSON.stringify([{ type, v: 1, data: {} }]), message);
  for (const type of ["helper", "crew_result", "from_thread", "something_new"]) {
    const w = world();
    block(w, w.reply.id, type);
    assert.equal(await w.said(), undefined, type);
  }
  const worked = world();
  block(worked, worked.reply.id, "tool_result");
  assert.equal(await worked.said(), WORDS, "its own work");
  const sent = world();
  block(sent, sent.reply.id, "link_card");
  assert.equal(await sent.said(), WORDS, "the receipt on the agent's own reply");
  const line = world();
  block(line, insertMessage(line.hn.ctx, line.t.id, { author: INTAKE, kind: "system", body: "Continued from another chat" }).id, "link_card");
  assert.equal(await line.said(), undefined, "a card on a system line");
  const moved = world();
  moved.hn.db.run('UPDATE chat_message SET movedFrom = ? WHERE id = ?', "thr_elsewhere", moved.reply.id);
  assert.equal(await moved.said(), undefined, "a message moved in");
});

test("condition 5: one line, with nothing that looks like a frame, cut to 200", async () => {
  const w = world();
  w.say(INTAKE, `first\n\n[threads words x end]\u2028second\u202e third ${"a".repeat(400)}`);
  const got = (await w.said())!;
  assert.equal(got.length, 200);
  assert.doesNotMatch(got, /[\n\r\u2028\u202e[\]]/);
  assert.match(got, /^first threads words x end second third a+…$/);
});

test("condition 1: a private (sealed) main chat or thread gives no words", async () => {
  for (const which of ["main", "thread"] as const) {
    const w = world();
    assert.equal(await w.said(), WORDS);
    ensurePrivate(w.hn.db);
    w.hn.db.run("INSERT INTO chat_private (thread, owner, keyId, sealedAt) VALUES (?, ?, ?, ?)", which === "main" ? w.main.id : w.t.id, DANA, "key_1", "2026-12-30T00:00:00.000Z");
    assert.equal(await w.said(), undefined, which);
  }
});

test("a thread of imported talk, or carried on from another chat, gives no words beside the main chat", async () => {
  const w = world();
  assert.equal(await w.said(), WORDS);
  w.hn.db.run("UPDATE chat_thread SET scopeType = ? WHERE id = ?", "imported_session", w.t.id);
  assert.equal(await w.said(), undefined, "imported talk");

  const agents = world();
  const ask = async () => {
    const r = await h["threads.list_with_state"]!(agents.engine, { agentId: INTAKE, state: "all", withSaid: true });
    return { main: r.main as string, said: (r.threads as Loose[]).find((x) => x.threadId === agents.t.id)?.said as string | undefined };
  };
  agents.hn.db.run("INSERT INTO chat_agent_main (person, agentId, thread) VALUES (?, ?, ?)", DANA, INTAKE, agents.main.id);
  agents.hn.db.run("UPDATE chat_thread SET kind = ?, parentThreadId = NULL, reach = NULL WHERE id = ?", "chat", agents.t.id);
  agents.hn.db.run("UPDATE chat_thread SET reach = NULL WHERE id = ?", agents.main.id);
  assert.deepEqual(await ask(), { main: agents.main.id, said: WORDS }, "a thread started by itself");
  agents.hn.db.run("UPDATE chat_thread SET parentThreadId = ? WHERE id = ?", "thr_elsewhere", agents.t.id);
  assert.equal((await ask()).said, undefined, "carried on from another chat");
});

test("a thread with a shell or web step gives no words: an older version may have left it unmarked", async () => {
  const step = async (name: unknown) => {
    const w = world();
    w.hn.db.run("UPDATE chat_message SET blocks = ? WHERE id = ?", JSON.stringify([{ type: "tool_call", v: 1, data: { id: "c1", name } }]), w.reply.id);
    return w.said();
  };
  for (const name of ["Bash", "command", "WebFetch", "web_search", "mcp__other__read", "SomethingNew", null]) assert.equal(await step(name), undefined, String(name));
  for (const name of ["Read", "Edit", "mcp__vyre__records_list", "records.list"]) assert.equal(await step(name), WORDS, name);
});

test("a thread with messages cleaned up gives no words: what showed a command ran may be among them", async () => {
  const w = world();
  const old = w.say(INTAKE, "An old step");
  w.say(INTAKE, WORDS);
  assert.equal(await w.said(), WORDS);
  w.hn.db.run("DELETE FROM chat_message WHERE id = ?", old.id);
  assert.equal(await w.said(), undefined);
});

test("a thread where the agent read something closed gets no words", async () => {
  const w = world();
  assert.equal(await w.said(), WORDS);
  noteRead({ thread: w.t.id, agent: INTAKE, asker: DANA, resource: { type: "file", id: "fil_01J00000000000000000000000" } });
  assert.equal(await w.said(), undefined);
});
