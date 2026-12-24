// chat.round.decide (chat gap G57): go with one agent's answer after a message asked several. One quiet "Decided" line, only by the person who asked, only for an agent that answered after the message.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { onDiscussionMessage } from "../handlers/round.ts";
import { DANA, INTAKE, DRAFTER, failure, harness } from "../fixtures/harness.ts";

type Fn = (ctx: any, input: any) => Promise<any>;
const h = handlers as unknown as Record<string, Fn>;
let n = 0;
const key = (): string => `rd-${++n}`;

async function world() {
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "search.resolve": (i: any) => ({ hit: { title: i.itemId === INTAKE ? "Intake Agent" : "Drafter Agent" } }),
    },
  });
  const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: key() }))
    .thread.threadId as string;
  const asked = (
    await h["chat.post"]!(hn.ctx, {
      threadId: t,
      body: "@Intake @Drafter which storage?",
      mentions: [
        { kind: "agent", id: INTAKE },
        { kind: "agent", id: DRAFTER },
      ],
      idempotencyKey: key(),
    })
  ).message.messageId as string;
  await h["chat.post"]!(hn.as({ kind: "agent", id: INTAKE }, DANA), {
    threadId: t,
    body: "Object storage.",
    idempotencyKey: key(),
  });
  return { hn, t, asked };
}
const lines = (hn: ReturnType<typeof harness>, t: string) =>
  hn.rows("SELECT body, author FROM chat_message WHERE thread = ? AND kind = 'system'", t);

test("the person who asked goes with an agent that answered: one Decided line, authored by them", async () => {
  const { hn, t, asked } = await world();
  const out = await h["chat.round.decide"]!(hn.ctx, {
    threadId: t,
    messageId: asked,
    agentId: INTAKE,
    idempotencyKey: key(),
  });
  assert.ok(out.messageId);
  assert.deepEqual(
    lines(hn, t).map((r) => [r["body"], r["author"]]),
    [["Decided: Going with Intake's answer", DANA]],
  );
});

test("an agent that has not answered, and a message that is not in the chat, are refused with no line", async () => {
  const { hn, t, asked } = await world();
  assert.equal(
    await failure(() =>
      h["chat.round.decide"]!(hn.ctx, { threadId: t, messageId: asked, agentId: DRAFTER, idempotencyKey: key() }),
    ),
    "validation.bad_input",
  );
  assert.equal(
    await failure(() =>
      h["chat.round.decide"]!(hn.ctx, { threadId: t, messageId: "msg_nope", agentId: INTAKE, idempotencyKey: key() }),
    ),
    "validation.not_found",
  );
  assert.deepEqual(lines(hn, t), []);
});

test("discuss: the thread under the ask gets one message from the person with both answers, tagging the first agent; one answer is too few", async () => {
  const holder: { ctx?: any } = {};
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "search.resolve": (i: any) => ({ hit: { title: i.itemId === INTAKE ? "Intake Agent" : "Drafter Agent" } }),
      "chat.thread": (i: any) => h["chat.thread"]!(holder.ctx, i),
    },
  });
  holder.ctx = hn.ctx;
  const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: key() }))
    .thread.threadId as string;
  const asked = (
    await h["chat.post"]!(hn.ctx, {
      threadId: t,
      body: "@Intake @Drafter which storage?",
      mentions: [
        { kind: "agent", id: INTAKE },
        { kind: "agent", id: DRAFTER },
      ],
      idempotencyKey: key(),
    })
  ).message.messageId as string;
  const a = hn.as({ kind: "agent", id: INTAKE }, DANA);
  await h["chat.post"]!(a, { threadId: t, body: "Object storage.", idempotencyKey: key() });
  assert.equal(
    await failure(() => h["chat.round.discuss"]!(hn.ctx, { threadId: t, messageId: asked, idempotencyKey: key() })),
    "validation.bad_input",
    "one answer is not a discussion",
  );
  assert.deepEqual(hn.rows("SELECT id FROM chat_thread WHERE kind = 'thread'"), [], "nothing was opened");
  await h["chat.post"]!(hn.as({ kind: "agent", id: DRAFTER }, DANA), {
    threadId: t,
    body: "The server disk.",
    idempotencyKey: key(),
  });
  const out = await h["chat.round.discuss"]!({ ...hn.ctx, origin: "user", depth: 0 }, { threadId: t, messageId: asked, idempotencyKey: "disc-1" });
  const seeds = hn.rows("SELECT id, body, kind, author, blocks FROM chat_message WHERE thread = ?", out.threadId);
  assert.equal(seeds.length, 1);
  const seed = seeds[0]!;
  assert.equal(seed["kind"], "quiet", "a quiet line: drawn as a line, never as the person's words");
  assert.equal(seed["author"], DANA);
  // the first agent's mention is kept (notifications and the reply pace read these rows)
  assert.deepEqual(
    hn.rows("SELECT person, thread FROM chat_mention WHERE message = ?", seed["id"]),
    [{ person: INTAKE, thread: out.threadId }],
    "the mention of the first agent is recorded",
  );
  assert.match(String(seed["blocks"]), /"type":"discussion_seed"/);
  assert.match(String(seed["body"]), /Intake: Object storage\./);
  assert.match(String(seed["body"]), /Drafter: The server disk\./);
  assert.match(String(seed["body"]), /Decided:/);
  const sent = hn.named("message.received").find((e) => e.payload["messageId"] === seed["id"]);
  assert.ok(sent, "the first agent is told");
  assert.equal(sent.payload["typed"], undefined, "it quotes what agents wrote, so it never counts as the person's own words");
  assert.doesNotMatch(
    String(seed["body"]),
    /you answered on your own/,
    "the seed is short: the answers and one request",
  );
  assert.deepEqual(
    hn.emitted
      .filter((e) => e.name === "message.received" && e.subject === out.threadId)
      .map((e) => (e.payload as any).mentions),
    [[{ kind: "agent", id: INTAKE }]],
    "it wakes the first agent like a mention",
  );
  assert.deepEqual(
    hn.rows("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", t).map((r) => r["body"]),
    ["Discussion: Intake and Drafter are talking it over"],
    "one line in the chat says where the talk is",
  );
});

test("only a person presses: an agent acting for the asker cannot decide or start a discussion", async () => {
  const { hn, t, asked } = await world();
  const agent = hn.as({ kind: "agent", id: INTAKE }, DANA);
  assert.equal(
    await failure(() =>
      h["chat.round.decide"]!(agent, { threadId: t, messageId: asked, agentId: INTAKE, idempotencyKey: key() }),
    ),
    "permission.role_lacks_permission",
  );
  assert.equal(
    await failure(() => h["chat.round.discuss"]!(agent, { threadId: t, messageId: asked, idempotencyKey: key() })),
    "permission.role_lacks_permission",
  );
  assert.deepEqual(lines(hn, t), []);
});

test("one decision per round: the same agent again is quiet, the other agent replaces the line, and a round the asker has moved past cannot be decided", async () => {
  const { hn, t, asked } = await world();
  await h["chat.post"]!(hn.as({ kind: "agent", id: DRAFTER }, DANA), {
    threadId: t,
    body: "Disk.",
    idempotencyKey: key(),
  });
  const first = await h["chat.round.decide"]!(hn.ctx, {
    threadId: t,
    messageId: asked,
    agentId: INTAKE,
    idempotencyKey: key(),
  });
  const again = await h["chat.round.decide"]!(hn.ctx, {
    threadId: t,
    messageId: asked,
    agentId: INTAKE,
    idempotencyKey: key(),
  });
  assert.equal(again.messageId, first.messageId, "the same press again is the same line");
  assert.equal(lines(hn, t).length, 1);
  const other = await h["chat.round.decide"]!(hn.ctx, {
    threadId: t,
    messageId: asked,
    agentId: DRAFTER,
    idempotencyKey: key(),
  });
  assert.equal(other.messageId, first.messageId, "the line is replaced, not added");
  const now = lines(hn, t);
  assert.equal(now.length, 1);
  assert.match(String(now[0]!["body"]), /Drafter/);
  // the asker asks again: the old round is over
  await h["chat.post"]!(hn.ctx, { threadId: t, body: "Next question", idempotencyKey: key() });
  assert.equal(
    await failure(() =>
      h["chat.round.decide"]!(hn.ctx, { threadId: t, messageId: asked, agentId: INTAKE, idempotencyKey: key() }),
    ),
    "validation.bad_input",
  );
  assert.equal(lines(hn, t).length, 1);
});

test("one discussion per message: a second press opens the thread that is there and starts nothing", async () => {
  const holder: { ctx?: any } = {};
  let seeds = 0;
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "search.resolve": () => ({ hit: { title: "Intake Agent" } }),
      "chat.thread": (i: any) => h["chat.thread"]!(holder.ctx, i),
      "chat.post": (i: any) => {
        seeds++;
        return h["chat.post"]!(holder.ctx, i);
      },
    },
  });
  holder.ctx = hn.ctx;
  const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: key() }))
    .thread.threadId as string;
  const asked = (
    await h["chat.post"]!(hn.ctx, {
      threadId: t,
      body: "@Intake @Drafter which storage?",
      mentions: [
        { kind: "agent", id: INTAKE },
        { kind: "agent", id: DRAFTER },
      ],
      idempotencyKey: key(),
    })
  ).message.messageId as string;
  seeds = 0;
  for (const who of [INTAKE, DRAFTER])
    await h["chat.post"]!(hn.as({ kind: "agent", id: who }, DANA), {
      threadId: t,
      body: `${who} says`,
      idempotencyKey: key(),
    });
  seeds = 0;
  const one = await h["chat.round.discuss"]!(hn.ctx, { threadId: t, messageId: asked, idempotencyKey: key() });
  const two = await h["chat.round.discuss"]!(hn.ctx, { threadId: t, messageId: asked, idempotencyKey: key() });
  assert.equal(two.threadId, one.threadId, "the same thread");
  assert.equal(
    hn.rows("SELECT id FROM chat_message WHERE thread = ? AND kind = 'quiet'", one.threadId).length,
    1,
    "the seed went in once",
  );
  assert.equal(
    hn
      .rows("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", t)
      .filter((r) => /Discussion/.test(String(r["body"]))).length,
    1,
    "one Discussion line",
  );
});

test("the talking-it-over line becomes the decision when an agent ends on Decided, says they did not settle it when the talk ends without one, and stays while it goes on", async () => {
  const holder: { ctx?: any } = {};
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "search.resolve": () => ({ hit: { title: "Intake Agent" } }),
      "chat.thread": (i: any) => h["chat.thread"]!(holder.ctx, i),
      "chat.post": (i: any) => h["chat.post"]!(holder.ctx, i),
    },
  });
  holder.ctx = hn.ctx;
  const start = async () => {
    const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: key() }))
      .thread.threadId as string;
    const asked = (
      await h["chat.post"]!(hn.ctx, {
        threadId: t,
        body: "@Intake @Drafter which storage?",
        mentions: [
          { kind: "agent", id: INTAKE },
          { kind: "agent", id: DRAFTER },
        ],
        idempotencyKey: key(),
      })
    ).message.messageId as string;
    for (const who of [INTAKE, DRAFTER])
      await h["chat.post"]!(hn.as({ kind: "agent", id: who }, DANA), {
        threadId: t,
        body: `${who} says`,
        idempotencyKey: key(),
      });
    const { threadId } = await h["chat.round.discuss"]!(hn.ctx, {
      threadId: t,
      messageId: asked,
      idempotencyKey: key(),
    });
    return { t, threadId: threadId as string };
  };
  const say = async (
    threadId: string,
    who: string,
    body: string,
    mentions: Array<{ kind: string; id: string }> = [],
  ) => {
    const r = await h["chat.post"]!(hn.as({ kind: "agent", id: who }, DANA), {
      threadId,
      body,
      mentions,
      idempotencyKey: key(),
    });
    onDiscussionMessage(hn.ctx, {
      payload: { threadId, messageId: r.message.messageId, author: { kind: "agent", id: who }, mentions },
    });
  };
  const card = (t: string) =>
    hn.rows("SELECT body FROM chat_message WHERE thread = ? AND kind = 'system'", t).map((r) => r["body"]);
  // it goes on while the next agent is handed the turn
  const a = await start();
  await say(a.threadId, INTAKE, "Fair point.", [{ kind: "agent", id: DRAFTER }]);
  assert.deepEqual(card(a.t), ["Discussion: Intake and Intake are talking it over"]);
  // it ends on a Decided line: the line is the decision
  await say(a.threadId, DRAFTER, "Decided: the server disk for now, object storage later.");
  assert.deepEqual(card(a.t), ["Agents decided: the server disk for now, object storage later."]);
  // a later plain agent message does not overwrite the outcome
  await say(a.threadId, INTAKE, "One more thought.");
  await say(a.threadId, DRAFTER, "Decided: something else.");
  assert.deepEqual(card(a.t), ["Agents decided: the server disk for now, object storage later."]);
  // the talk stops with no one handed the turn and no Decided line
  const b = await start();
  await say(b.threadId, INTAKE, "I do not know.");
  assert.deepEqual(card(b.t), ["They did not settle it"]);
  // the cap: four agent turns without a Decided line, said as the cap
  const c = await start();
  for (const who of [INTAKE, DRAFTER, INTAKE, DRAFTER])
    await say(c.threadId, who, "Still thinking.", [{ kind: "agent", id: INTAKE }]);
  assert.deepEqual(card(c.t), ["They used their 4 turns without settling it. Ask again to go on."]);
});

// Mutants the reviewer found alive (r-agents): the event, the version bump and the lead are what an open chat and a reload depend on, so each is pinned here and not only in a browser walk.
test("the outcome line: an agent's Decided edits it in place, bumps its version, emits message.edited for the chat, and leads with Agents decided", async () => {
  const holder: { ctx?: any } = {};
  const hn = harness({
    calls: {
      "agents.get": () => ({ agent: {} }),
      "search.resolve": () => ({ hit: { title: "Intake Agent" } }),
      "chat.thread": (i: any) => h["chat.thread"]!(holder.ctx, i),
    },
  });
  holder.ctx = hn.ctx;
  const t = (await h["chat.start"]!(hn.ctx, { kind: "chat", agentIds: [INTAKE, DRAFTER], idempotencyKey: key() }))
    .thread.threadId as string;
  const asked = (
    await h["chat.post"]!(hn.ctx, {
      threadId: t,
      body: "@Intake @Drafter which storage?",
      mentions: [
        { kind: "agent", id: INTAKE },
        { kind: "agent", id: DRAFTER },
      ],
      idempotencyKey: key(),
    })
  ).message.messageId as string;
  for (const who of [INTAKE, DRAFTER])
    await h["chat.post"]!(hn.as({ kind: "agent", id: who }, DANA), {
      threadId: t,
      body: `${who} says`,
      idempotencyKey: key(),
    });
  const { threadId } = await h["chat.round.discuss"]!(hn.ctx, { threadId: t, messageId: asked, idempotencyKey: key() });
  const card = () =>
    hn.rows("SELECT id, version, blocks, updated_at FROM chat_message WHERE thread = ? AND kind = 'system'", t)[0]!;
  const before = card();
  const edits = () => hn.emitted.filter((e) => e.name === "message.edited");
  const nEdits = edits().length;
  const r = await h["chat.post"]!(hn.as({ kind: "agent", id: DRAFTER }, DANA), {
    threadId,
    body: "Decided: the disk.",
    idempotencyKey: key(),
  });
  onDiscussionMessage(hn.ctx, {
    payload: { threadId, messageId: r.message.messageId, author: { kind: "agent", id: DRAFTER }, mentions: [] },
  });
  const after = card();
  assert.equal(
    Number(after["version"]),
    Number(before["version"]) + 1,
    "the row's version moved, so replicas take the change",
  );
  assert.ok(Number(after["updated_at"]) >= Number(before["updated_at"] ?? 0));
  assert.match(
    String(after["blocks"]),
    /"lead":"Agents decided"/,
    "an agent's words are not led as a person's Decided",
  );
  assert.doesNotMatch(String(after["blocks"]), /"lead":"Decided"/);
  const fresh = edits().slice(nEdits);
  assert.deepEqual(
    fresh.map((e) => [e.subject, e.payload["threadId"], e.payload["messageId"]]),
    [[t, t, String(before["id"])]],
    "one message.edited, for the chat the line is in",
  );
});

test("deciding with the other agent replaces the line in place: version up, message.edited for the chat, still led by the person's Decided", async () => {
  const { hn, t, asked } = await world();
  await h["chat.post"]!(hn.as({ kind: "agent", id: DRAFTER }, DANA), {
    threadId: t,
    body: "Disk.",
    idempotencyKey: key(),
  });
  const first = await h["chat.round.decide"]!(hn.ctx, {
    threadId: t,
    messageId: asked,
    agentId: INTAKE,
    idempotencyKey: key(),
  });
  const row = () => hn.rows("SELECT version, blocks FROM chat_message WHERE id = ?", first.messageId)[0]!;
  const v0 = Number(row()["version"]);
  const n0 = hn.emitted.filter((e) => e.name === "message.edited").length;
  await h["chat.round.decide"]!(hn.ctx, { threadId: t, messageId: asked, agentId: DRAFTER, idempotencyKey: key() });
  assert.equal(Number(row()["version"]), v0 + 1);
  assert.match(String(row()["blocks"]), /"lead":"Decided"/, "a person's press keeps the bare Decided");
  assert.deepEqual(
    hn.emitted
      .filter((e) => e.name === "message.edited")
      .slice(n0)
      .map((e) => [e.subject, e.payload["threadId"], e.payload["messageId"]]),
    [[t, t, first.messageId]],
  );
});
