// The chat to engine bridge (P-L2_23a): a person's message reaches engine.receive under chat's own id, the agent's text and blocks come back as chat posts in order,
// a routine turn is labelled via, and the agent's own posts never loop back into the engine. Real SQLite for the engine tables, a small in-memory chat for the other side.
import { NOT_ANY_MORE, NOT_FOR_YOU, PRIVATELY } from "../answer-audience.ts";
import { ANSWER_HELD } from "../../../agent/src/turn-engine/engine.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { answeredNote } from "../answered-message.ts";
import { createBridge, bridgeConsumers } from "../handlers/bridge.ts";
import type { AgentPost, Bridge, StreamEvent } from "../handlers/bridge.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { recordWork, workCardOf } from "../../../agent/src/tools/work-cards.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { DriverEvent, ResolvedAccount, TurnInput } from "../../../agent/src/turn-engine/types.ts";
import type { EngineCtx } from "../projections.ts";

const T = "thr_estate";
const LEAD = "agt_intake";
const WATCHER = "agt_watch";

interface ChatRow {
  messageId: string;
  threadId: string;
  threadSeq: number;
  author: { kind: string; id: string };
  body: string;
  blocks: unknown[];
  mentions: unknown[];
  via?: { routineOwner: string };
  depth: number;
  attachments?: string[];
  replyTo?: string;
  /** The agent that wrote the words, when an automation posted them in a person's name. */
  filledBy?: string;
}

function setup(opts: {
  /** The engine's own rows, as far as the bridge reads them. */
  db?: Parameters<typeof createBridge>[0]["db"];
  thread?: Record<string, unknown>;
  task?: Record<string, unknown>;
  account?: () => ResolvedAccount;
  agentModel?: string;
  log?: { warn(m: string, a?: Record<string, unknown>): void };
  stream?: (e: StreamEvent) => void;
  now?: () => number;
  soFar?: Parameters<typeof createBridge>[0]["soFar"];
  addressAsker?: (threadId: string, agentId: string) => boolean;
  refuse?: (p: AgentPost) => boolean;
  /** An agent is written down as working on a person's task (tasks.agent_on_it). */
  onIt?: (input: unknown) => void;
  /** The Gate's mark on a chat that reads the web on the vendor's side. */
  mark?: () => void;
  /** The server stopped between the wait and the start: this bridge is new and never heard that the turn was waiting. */
  afterRestart?: boolean;
  agents?: Array<{ agentId: string; mode: "lead" | "listen"; watches?: string }>;
  /** Where the talk of a message starts, as the chat says it (chat.talk). */
  talk?: () => { first?: string };
  /** Hold an agent's turn until this promise is settled, so two turns of two agents would overlap if the engine let them. */
  gate?: (agentId: string) => Promise<void> | undefined;
  screenWords?: (q: { threadId: string; agentId: string; asker: string; reply: string }) => Promise<{ body: string; withheld: boolean }>;
  script: readonly DriverEvent[] | ((i: TurnInput) => readonly DriverEvent[]);
}) {
  const h = harness();
  const chat: ChatRow[] = [];
  const echoes: Array<{ id: string; result: unknown }> = [];
  const asks: Array<{ threadId: string; messageId: string; since: unknown; asked: unknown; links: unknown; pressed?: unknown }> = [];
  const agents = opts.agents ?? [{ agentId: LEAD, mode: "lead" as const }];
  const ctx: EngineCtx = {
    ...h.ctx,
    async call(cap: string, input: unknown) {
      const b = input as { threadId: string; messageId?: string; fileId?: string };
      if (cap === "gate.grants.ask") {
        asks.push(input as (typeof asks)[number]);
        return { asked: 1 };
      }
      if (cap === "threads.get")
        return { thread: { threadId: T, kind: "chat", starter: "usr_dana", agents, ...(opts.thread ?? {}) } };
      if (cap === "tasks.get") return { task: opts.task ?? {} };
      if (cap === "tasks.agent_on_it" && opts.onIt) return opts.onIt(input);
      if (cap === "agents.get") {
        if (!opts.agentModel) throw new Error("no such agent");
        return { agent: { agentId: LEAD, model: opts.agentModel } };
      }
      if (cap === "chat.message.get") return { message: chat.find((r) => r.messageId === b.messageId) };
      if (cap === "files.get") {
        if (b.fileId === "fil_gone") throw new Error("not found");
        return { file: { fileId: b.fileId, name: b.fileId === "fil_1" ? "brief.docx" : "other.pdf" } };
      }
      if (cap === "chat.talk") return opts.talk?.() ?? {};
      if (cap === "chat.messages.list")
        return { messages: chat.filter((r) => r.threadId === b.threadId), hasMore: false };
      return h.ctx.call(cap, input);
    },
  };
  let bridge: Bridge;
  const postAs = async (agentId: string, p: AgentPost): Promise<void> => {
    // chat.post as the agent: stored under the clientId, then message.received like any message. Chat refuses a message with more than 20 blocks, as the real chat.post does.
    if (p.blocks.length > 20) throw new Error("A message can carry at most 20 blocks.");
    if (opts.refuse?.(p)) throw new Error("chat.post refused");
    const row: ChatRow = {
      messageId: p.clientId,
      threadId: p.threadId,
      threadSeq: chat.length + 1,
      author: { kind: "agent", id: agentId },
      body: p.body,
      blocks: p.blocks,
      mentions: p.mentions,
      depth: 1,
      ...(p.via ? { via: p.via } : {}),
    };
    chat.push(row);
    const result = await bridge.onEvent(ctx, {
      name: "message.received",
      payload: {
        messageId: row.messageId,
        threadId: T,
        author: { kind: "agent", id: agentId },
        mentions: p.mentions,
        depth: 1,
      },
    });
    echoes.push({ id: row.messageId, result });
  };
  bridge = createBridge({
    postAs,
    ...(opts.db ? { db: opts.db } : {}),
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.stream ? { stream: opts.stream } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.soFar ? { soFar: opts.soFar } : {}),
    ...(opts.addressAsker ? { addressAsker: opts.addressAsker } : {}),
    ...(opts.screenWords ? { screenWords: opts.screenWords } : {}),
    ...(opts.mark
      ? {
          callAs: async (cap: string, input: unknown) => {
            if (cap !== "gate.taint.mark") return ctx.call(cap, input);
            opts.mark!();
            return { ok: true };
          },
        }
      : {}),
  });
  const provider = scriptedProvider({ script: opts.script });
  const open = bridge.tap(provider.openSession);
  const engine = h.runtime({
    openSession: async (spec) => {
      const s = await open(opts.account ? { ...spec, account: opts.account() } : spec);
      if (!opts.gate) return s;
      return {
        ...s,
        send: (input: TurnInput) => {
          const wait = opts.gate!(input.agent.id);
          if (!wait) return s.send(input);
          return (async function* () {
            await wait;
            yield* s.send(input);
          })();
        },
        sendToolResult: (id: string, r: { ok: boolean; content: unknown }) => s.sendToolResult(id, r),
        inject: (m: unknown) => (s as unknown as { inject(m: unknown): void }).inject(m),
        cancel: () => s.cancel(),
        close: () => s.close(),
      } as typeof s;
    },
    schedule: () => () => {},
  });
  bridge.attach(
    opts.afterRestart
      ? { ...engine, subscribe: (fn) => engine.subscribe((e) => (e.type === "turn.queued" ? undefined : fn(e))) }
      : engine,
  );
  /** A person writes in chat: stored there first, then the consumer runs on message.received. */
  async function say(
    body: string,
    mentions: Array<{ kind: "agent" | "person"; id: string }> = [],
    id = `msg_p${chat.length + 1}`,
    extra: { replyTo?: string; attachments?: string[]; blocks?: unknown[]; typed?: boolean; onHome?: boolean; pressed?: boolean; ownAnswer?: boolean; word?: unknown; as?: string; wait?: boolean; nobodyHere?: boolean; filledBy?: string } = {},
  ) {
    const author = extra.as ?? "usr_dana";
    chat.push({
      messageId: id,
      threadId: T,
      threadSeq: chat.length + 1,
      author: { kind: "person", id: author },
      body,
      blocks: extra.blocks ?? [],
      mentions,
      depth: 0,
      ...(extra.attachments ? { attachments: extra.attachments } : {}),
      ...(extra.replyTo ? { replyTo: extra.replyTo } : {}),
      ...(extra.filledBy ? { filledBy: extra.filledBy } : {}),
    });
    const result = await bridge.onEvent(ctx, {
      name: "message.received",
      payload: {
        messageId: id,
        threadId: T,
        author: { kind: "person", id: author },
        mentions,
        depth: 0,
        ...(extra.typed ? { typed: true } : {}),
        ...(extra.onHome ? { onHome: true } : {}),
        ...(extra.pressed ? { pressed: true } : {}),
        ...(extra.word ? { word: extra.word } : {}),
        ...(extra.ownAnswer ? { ownAnswer: true } : {}),
        ...(extra.nobodyHere ? { nobodyHere: true } : {}),
      },
    });
    if (extra.wait === false) return { id, result };
    if (result.receivedAs) await engine.idle(T); // a skipped message opened no thread
    await bridge.flush();
    return { id, result };
  }
  return { h, chat, echoes, asks, ctx, bridge, engine, provider, say };
}

const reply = (text: string): DriverEvent[] => [
  { type: "text", text },
  { type: "usage", inputTokens: 5, outputTokens: 2 },
  { type: "done" },
];
const dbIds = (h: Harness): string[] =>
  h.rows("SELECT id FROM engine_messages ORDER BY thread_seq").map((r) => String(r["id"]));

test("a person's message reaches engine.receive under chat's own id and the engine has nothing else to read", async () => {
  const s = setup({ script: reply("Done.") });
  const { id, result } = await s.say("Please draft the closing letter.");
  assert.deepEqual(result, { receivedAs: [LEAD] });
  assert.equal(s.engine.turns(T).length, 1);
  assert.equal(s.engine.turns(T)[0]?.state, "completed");
  assert.equal(s.provider.sessions[0]?.inputs[0]?.trigger?.id, id, "the turn's trigger is the chat message, same id");
  assert.equal(s.provider.sessions[0]?.inputs[0]?.trigger?.body, "Please draft the closing letter.");
  assert.equal(dbIds(s.h)[0], id, "engine_messages holds the chat id");
});

test("the agent's text and blocks come back as one chat post by the agent, text first, blocks in order", async () => {
  const s = setup({
    script: [
      { type: "text", text: "Looking." },
      { type: "block", kind: "chart", payload: { n: 1 } },
      { type: "text", text: " Found it." },
      { type: "block", kind: "table", payload: { n: 2 } },
      { type: "done" },
    ],
  });
  await s.say("What did we file?");
  const posts = s.chat.filter((r) => r.author.id === LEAD);
  assert.equal(posts.length, 1);
  assert.equal(posts[0]?.body, "Looking. Found it.");
  assert.deepEqual(posts[0]?.blocks, [
    { type: "chart", v: 1, data: { n: 1 } },
    { type: "table", v: 1, data: { n: 2 } },
  ]);
  assert.equal(posts[0]?.via, undefined, "a person's turn carries no routine label");
});

test("a reply on a key of the Space says so to the post; the same agent on the person's own account does not", async () => {
  const base = {
    ref: "#Key",
    driver: "api",
    provider: "anthropic",
    kind: "key" as const,
    payer: "usr_dana",
    reason: "starter" as const,
  };
  let shared = true;
  const seen: AgentPost[] = [];
  const s = setup({
    script: reply("Done."),
    refuse: (p) => {
      seen.push(p);
      return false;
    },
    account: () => ({ ...base, ...(shared ? { shared: true } : {}) }),
  });
  await s.say("one");
  assert.equal(seen.at(-1)?.sharedKey, true);
  assert.equal(seen.at(-1)?.actingFor, "usr_dana", "the agent still speaks for that person");
  shared = false;
  await s.say("two");
  assert.equal(seen.at(-1)?.sharedKey, undefined, "a later turn on their own account is theirs");
});

test("posts go out in the order of the turns", async () => {
  let n = 0;
  const s = setup({ script: () => reply(`Answer ${++n}`) });
  await s.say("one");
  await s.say("two");
  await s.say("three");
  assert.deepEqual(
    s.chat.filter((r) => r.author.id === LEAD).map((r) => r.body),
    ["Answer 1", "Answer 2", "Answer 3"],
  );
  assert.deepEqual(
    s.chat.map((r) => r.threadSeq),
    [1, 2, 3, 4, 5, 6].slice(0, s.chat.length),
  );
});

test("the agent's own post never loops back: one turn per person message, one row per message, ids shared with chat", async () => {
  const s = setup({ script: reply("Done.") });
  const { id } = await s.say("Hello");
  assert.equal(s.engine.turns(T).length, 1, "no second turn from the echo");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.ok(post);
  assert.deepEqual(
    s.echoes.map((e) => e.result),
    [{ skipped: "known" }],
    "the echo is recognised by the engine's own row",
  );
  assert.deepEqual(dbIds(s.h), [id, post.messageId], "engine_messages is chat's id list, nothing more");
  // a replay of the person's message (the consumer runs at least once) is not received twice
  const again = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: { messageId: id, threadId: T, author: { kind: "person", id: "usr_dana" }, mentions: [], depth: 0 },
  });
  assert.deepEqual(again, { skipped: "known" });
  await s.engine.idle(T);
  assert.equal(s.engine.turns(T).length, 1);
});

test("the words a person typed ask, before the turn starts; the ask names the message and what it asked for", async () => {
  const s = setup({ script: reply("Done.") });
  const { id } = await s.say("Email the letter to lee@acme.test", [], "msg_typed", { typed: true });
  assert.deepEqual(
    s.asks.map((a) => [a.threadId, a.messageId]),
    [[T, id]],
  );
  assert.deepEqual(s.asks[0]!.asked, [{ act: "send", target: "lee@acme.test" }]);
});

test("a yes that answers a message counts for that message, never for what somebody else wrote last", async () => {
  const OFFER = "Shall I send the email to bob@acme.test?";
  const SMALL = "Shall I make it shorter?";
  const send = [{ act: "send", target: "" }];
  for (const [answered, last, opens] of [
    [SMALL, OFFER, []],
    [OFFER, SMALL, send],
    [OFFER, OFFER, send],
    [undefined, OFFER, send],
  ] as const) {
    const s = setup({ script: reply("Done.") });
    const wrote = (id: string, body: string): void =>
      void s.chat.push({ messageId: id, threadId: T, threadSeq: s.chat.length + 1, author: { kind: "agent", id: `agt_${id}` }, body, blocks: [], mentions: [], depth: 1, createdAt: id === "last" ? 900 : 100 } as ChatRow);
    if (answered) wrote("answered", answered);
    wrote("last", last);
    await s.say("Yes", [], "msg_yes", { typed: true, ...(answered ? { replyTo: "answered" } : {}) });
    assert.deepEqual(s.asks.at(-1)!.asked, opens, `${answered} / ${last}`);
    assert.equal(s.asks.at(-1)!.since, 900, "what was asked before the newest reply is over, whichever message is answered");
    const told = answeredNote({ id: "msg_yes", threadId: T, threadSeq: 9, author: { kind: "person", id: "usr_ana" }, mentions: [], depth: 0, body: "Yes" });
    if (!answered) continue;
    assert.equal(told?.author.id, "agt_answered", "an agent at work can be told which message it is");
    assert.ok(told!.body.includes(answered));
  }
});

test("below the line of a new talk nothing from above it counts: no offer for a plain yes, no order nobody answered", async () => {
  const OFFER = "Shall I send the email to bob@acme.test?";
  const send = [{ act: "send", target: "" }];
  const down = (): never => {
    throw new Error("down");
  };
  // who wrote what, in order, before the yes; the talk starts at `first`
  for (const [what, before, talk, asked, since, replyTo] of [
    ["the yes opens the new talk", ["offer"], () => ({ first: "msg_yes" }), [], undefined, undefined],
    ["the yes is the second line of the new talk", ["offer", "hello"], () => ({ first: "hello" }), [], 199, undefined],
    ["the offer was made in the new talk", ["hello", "offer"], () => ({ first: "hello" }), send, 200, undefined],
    ["the new talk began before all that is read", ["offer"], () => ({ first: "msg_long_ago" }), send, 100, undefined],
    ["the older offer is answered by name", ["offer"], () => ({ first: "msg_yes" }), send, undefined, "offer"],
    ["the chat can not say where the talk starts", ["offer"], down, [], undefined, undefined],
  ] as const) {
    const s = setup({ script: reply("Done."), talk });
    before.forEach((id, i) =>
      s.chat.push({
        messageId: id, threadId: T, threadSeq: i + 1, body: id === "offer" ? OFFER : "Hello", blocks: [], mentions: [], depth: 0, createdAt: (i + 1) * 100,
        author: id === "offer" ? { kind: "agent", id: LEAD } : { kind: "person", id: "usr_dana" },
      } as ChatRow),
    );
    await s.say("Yes", [], "msg_yes", { typed: true, ...(replyTo ? { replyTo } : {}) });
    assert.deepEqual(s.asks.at(-1)!.asked, asked, what);
    assert.equal(s.asks.at(-1)!.since, since, `${what}: orders up to here are over`);
  }
});

test("a plain yes typed on Home answers no offer made in the chat, which Home does not show", async () => {
  const s = setup({ script: reply("Done.") });
  s.chat.push({ messageId: "offer", threadId: T, threadSeq: 1, author: { kind: "agent", id: LEAD }, body: "Shall I send the email to bob@acme.test?", blocks: [], mentions: [], depth: 1, createdAt: 100 } as ChatRow);
  await s.say("Yes", [], "msg_yes", { typed: true, onHome: true });
  assert.deepEqual(s.asks.at(-1)!.asked, []);
});

test("a yes that answers a person, or a message that is gone, opens nothing an agent offered", async () => {
  for (const to of ["msg_ana", "msg_gone"]) {
    const s = setup({ script: reply("Done.") });
    const row = { threadId: T, blocks: [], mentions: [], depth: 0 };
    s.chat.push({ ...row, messageId: "msg_ana", threadSeq: 1, author: { kind: "person", id: "usr_ana" }, body: "Shall I send the email to bob@acme.test?" });
    s.chat.push({ ...row, messageId: "msg_offer", threadSeq: 2, author: { kind: "agent", id: LEAD }, body: "Shall I send the email to bob@acme.test?" });
    await s.say("Yes", [], "msg_yes", { typed: true, replyTo: to });
    assert.deepEqual(s.asks.at(-1)!.asked, [], to);
  }
});

test("a line the server posted in a person's name asks for nothing, whatever it says", async () => {
  const s = setup({ script: reply("Done.") });
  await s.say("Email the letter to lee@acme.test");
  assert.deepEqual(s.asks, []);
});

test("an agent's post asks for nothing, even one that claims to be typed", async () => {
  const s = setup({ script: reply("Seen.") });
  s.chat.push({
    messageId: "msg_agent",
    threadId: T,
    threadSeq: 1,
    author: { kind: "agent", id: "agt_docs" },
    body: "Email the letter to lee@acme.test",
    blocks: [],
    mentions: [],
    depth: 0,
  });
  await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_agent",
      threadId: T,
      author: { kind: "agent", id: "agt_docs" },
      actingFor: "usr_dana",
      mentions: [],
      depth: 0,
      typed: true,
    },
  });
  await s.engine.idle(T);
  assert.deepEqual(s.asks, []);
});

test("a message the engine has seen asks once", async () => {
  const s = setup({ script: reply("Done.") });
  await s.say("Email the letter to lee@acme.test", [], "msg_once", { typed: true });
  await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_once",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
      typed: true,
    },
  });
  assert.equal(s.asks.length, 1);
});

test("a routine turn posts with via.routineOwner", async () => {
  const s = setup({ agents: [{ agentId: WATCHER, mode: "listen", watches: "channel" }], script: reply("Noted.") });
  await s.say("New filing arrived."); // no lead, nobody mentioned: the watcher acts unasked
  const post = s.chat.find((r) => r.author.id === WATCHER);
  assert.ok(post, "the watcher posted");
  assert.deepEqual(post.via, { routineOwner: "usr_dana" });
});

test("a routine turn that waited through a restart still posts with via.routineOwner", async () => {
  const s = setup({
    agents: [{ agentId: WATCHER, mode: "listen", watches: "channel" }],
    script: reply("Noted."),
    afterRestart: true,
  });
  await s.say("New filing arrived.");
  assert.deepEqual(s.chat.find((r) => r.author.id === WATCHER)?.via, { routineOwner: "usr_dana" });
});

test("a turn with blocks and no text posts the blocks, and the bridge's own post is skipped by the consumer", async () => {
  const s = setup({ script: [{ type: "block", kind: "chart", payload: { n: 1 } }, { type: "done" }] });
  await s.say("Chart it");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.ok(post);
  assert.equal(post.body, "");
  assert.deepEqual(post.blocks, [{ type: "chart", v: 1, data: { n: 1 } }]);
  assert.ok(post.messageId.startsWith("msg_brg"));
  assert.deepEqual(
    s.echoes.map((e) => e.result),
    [{ skipped: "own_post" }],
  );
  assert.equal(s.engine.turns(T).length, 1);
});

test("a failed turn becomes a status block in the chat", async () => {
  const s = setup({ script: [{ type: "error", code: "rate_limited", message: "slow down" }] });
  await s.say("Go");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.ok(post);
  assert.deepEqual(post.blocks, [
    { type: "turn_status", v: 1, data: { state: "failed", turnId: s.engine.turns(T)[0]?.id, code: "rate_limited", step: "Ask it again" } },
  ]);
});

test("a try that fails again says which try it was made from, so the chat keeps one card for the message", async () => {
  const slow = { type: "error" as const, code: "rate_limited", message: "slow down" };
  const tried = new Map<string, string>();
  const db = { all: (_sql: string, turn: string) => (tried.has(turn) ? [{ retry_of: tried.get(turn) }] : []) };
  const s = setup({ script: [slow], db: db as unknown as NonNullable<Parameters<typeof setup>[0]["db"]>, stream: (e) => {
    if (e.kind === "start" && first && e.turnId !== first) tried.set(e.turnId, first);
    else if (e.kind === "start") first = e.turnId;
  } });
  let first = "";
  await s.say("Go");
  await s.say("Go again");
  const cards = s.chat.filter((r) => r.author.id === LEAD).map((r) => (r.blocks?.[0] as { data: Record<string, unknown> }).data);
  assert.equal(cards.length, 2);
  assert.equal(cards[0]!["retryOf"], undefined);
  assert.equal(cards[1]!["retryOf"], first);
});

test("an engine that died on the server's sandbox or a missing image carries a fixed `why` word in the chat's status block, never the engine's text (rc.22 bug 11)", async () => {
  const sandbox = setup({
    script: [
      {
        type: "error",
        code: "engine.cli_error",
        message:
          "claude exited with code 1: bwrap: No permissions to create new namespace, likely because the kernel does not allow non-privileged user namespaces",
      },
    ],
  });
  await sandbox.say("Go");
  const data = (sandbox.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data;
  assert.equal(data["why"], "sandbox");
  assert.equal(data["exit"], "1");
  assert.ok(!JSON.stringify(data).includes("bwrap"), "the engine's words are not carried");
  const image = setup({
    script: [
      { type: "error", code: "engine.cli_error", message: "Unable to find image 'vyre/agent-computer:1' locally" },
    ],
  });
  await image.say("Go");
  assert.equal(
    (image.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data["why"],
    "image",
  );
  const plain = setup({
    script: [{ type: "error", code: "engine.cli_error", message: "the engine exited with code 137" }],
  });
  await plain.say("Go");
  assert.equal(
    (plain.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data["why"],
    undefined,
  );
});

test("a failed reply carries why the engine failed, and nothing when the engine gave none", async () => {
  const dataOf = async (message: string): Promise<Record<string, unknown>> => {
    const s = setup({ script: [{ type: "error", code: "engine.cli_error", message }] });
    await s.say("Go");
    return (s.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data;
  };
  assert.equal((await dataOf("ENOSPC: no space left on device"))["said"], "The server's disk is full.");
  assert.ok(!("said" in (await dataOf("The engine ended before it answered."))));
  assert.ok(
    !("said" in (await dataOf("bwrap: No permissions to create new namespace"))),
    "the card names this cause itself",
  );
});

test("the program's words under another code are on no card and in no log line either", async () => {
  for (const code of ["engine.model_unavailable", "provider.rate_limited"]) {
    const warns: unknown[] = [];
    const s = setup({
      script: [{ type: "error", code, message: 'selected model not found: "we will let Noah go on Friday"' }],
      log: { warn: (m, a) => warns.push([m, a]) },
    });
    await s.say("Go");
    assert.match(JSON.stringify(warns), /a turn failed/, code);
    assert.doesNotMatch(JSON.stringify([warns, s.chat]), /Noah/, code);
  }
});

test("what the engine's program printed is in no message and no log line of a failed reply: it can quote what only one person may read", async () => {
  const warns: unknown[] = [];
  const s = setup({
    script: [{ type: "error", code: "engine.cli_error", message: 'too long: "we will let Noah go on Friday"' }],
    log: { warn: (m, a) => warns.push([m, a]) },
  });
  await s.say("Go");
  assert.match(JSON.stringify(warns), /a turn failed.*can not be shown here/);
  assert.doesNotMatch(JSON.stringify([warns, s.chat]), /Noah/);
});

test("a missing engine and an unreadable Vault carry what the chat needs to say precisely: the program, the Vault's own code, nothing else", async () => {
  const missing = setup({
    script: [{ type: "error", code: "engine.cli_missing", message: "codex is not installed on this computer." }],
  });
  await missing.say("Go");
  assert.deepEqual(missing.chat.find((r) => r.author.id === LEAD)?.blocks, [
    {
      type: "turn_status",
      v: 1,
      data: { state: "failed", turnId: missing.engine.turns(T)[0]?.id, code: "engine.cli_missing", step: "Install it or pick another AI", program: "codex" },
    },
  ]);
  const notSetUp = setup({
    script: [
      { type: "error", code: "engine.cli_missing", message: "grok is not installed on this computer (offline)." },
    ],
  });
  await notSetUp.say("Go");
  assert.deepEqual(
    (notSetUp.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data,
    {
      state: "failed",
      turnId: notSetUp.engine.turns(T)[0]?.id,
      code: "engine.cli_missing",
      step: "Install it or pick another AI",
      program: "grok",
      setup: "offline",
    },
    "why Vyre's own install did not finish, as one fixed word",
  );
  const odd = setup({
    script: [
      { type: "error", code: "engine.cli_missing", message: "codex is not installed on this computer (rm -rf)." },
    ],
  });
  await odd.say("Go");
  assert.equal(
    (odd.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data["setup"],
    undefined,
    "only the known reasons are carried",
  );
  const free = setup({ script: [{ type: "error", code: "engine.cli_missing", message: "rm -rf is not installed" }] });
  await free.say("Go");
  assert.equal(
    (free.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data["program"],
    undefined,
    "only the engines are named",
  );
  const vault = setup({
    script: [
      {
        type: "error",
        code: "engine.vault_unreadable",
        message: "The Vault could not be read (provider.unavailable).",
      },
    ],
  });
  await vault.say("Go");
  assert.equal(
    (vault.chat.find((r) => r.author.id === LEAD)?.blocks[0] as { data: Record<string, unknown> }).data["reason"],
    "provider.unavailable",
  );
});

test("an agent message the engine did not write is received like any other (an outside post)", async () => {
  const s = setup({
    agents: [
      { agentId: LEAD, mode: "lead" },
      { agentId: "agt_docs", mode: "listen" },
    ],
    script: reply("Seen."),
  });
  await s.say("hi");
  s.chat.push({
    messageId: "msg_outside",
    threadId: T,
    threadSeq: 9,
    author: { kind: "agent", id: "agt_docs" },
    body: "FYI",
    blocks: [],
    mentions: [],
    depth: 0,
  });
  const r = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_outside",
      threadId: T,
      author: { kind: "agent", id: "agt_docs" },
      mentions: [],
      depth: 0,
    },
  });
  assert.deepEqual(r, { receivedAs: [LEAD] }, "no echo guard hides a message the engine never stored");
  await s.engine.idle(T);
  assert.ok(dbIds(s.h).includes("msg_outside"));
});

test("history is copied under chat ids when the thread first opens, and an edit reaches the mirror", async () => {
  const s = setup({ script: reply("ok") });
  s.chat.push({
    messageId: "msg_old1",
    threadId: T,
    threadSeq: 1,
    author: { kind: "person", id: "usr_dana" },
    body: "earlier",
    blocks: [],
    mentions: [],
    depth: 0,
  });
  const { id } = await s.say("now");
  assert.deepEqual(dbIds(s.h).slice(0, 2), ["msg_old1", id]);
  assert.equal(s.provider.sessions[0]?.inputs[0]?.history[0]?.body, "earlier");
  s.chat.find((r) => r.messageId === id)!.body = "now, corrected";
  await s.bridge.onEvent(s.ctx, { name: "message.edited", payload: { messageId: id, threadId: T } });
  assert.equal(s.h.rows("SELECT body FROM engine_messages WHERE id = ?", id)[0]?.["body"], "now, corrected");
});

test("changed words take back what they asked for; unless they are only thanks, everything this chat still waits to send asks again", async () => {
  const s = setup({ script: reply("ok") });
  const { id } = await s.say("Thanks");
  const edit = async (body: string): Promise<unknown[]> => {
    s.asks.length = 0;
    s.chat.find((r) => r.messageId === id)!.body = body;
    await s.bridge.onEvent(s.ctx, { name: "message.edited", payload: { messageId: id, threadId: T } });
    return s.asks;
  };
  const own = { threadId: T, messageId: id, asked: [], takeBack: true };
  assert.deepEqual(await edit("Thank you!"), [own]);
  assert.deepEqual(await edit("Do not send it"), [own, { threadId: T, messageId: id, asked: [], ends: "all", callsOff: "here", pressed: true }]);
});

test("a thread with no agents is left alone, and a host without an engine skips", async () => {
  const s = setup({ agents: [], script: reply("x") });
  const { result } = await s.say("anyone?");
  assert.deepEqual(result, { skipped: "no_agents" });
  assert.equal(s.h.rows("SELECT id FROM engine_messages").length, 0);
  const bare = createBridge({ postAs: async () => {} });
  assert.deepEqual(
    await bare.onEvent(s.ctx, { name: "message.received", payload: { messageId: "msg_x", threadId: T } }),
    { skipped: "engine_not_running" },
  );
});

test("a thread the bridge cannot read is skipped as unreadable, never as having no agents (rc.22 bug 15: the log said not_found, no_agents for a chat that had its agent)", async () => {
  const s = setup({ script: reply("x") });
  s.chat.push({
    messageId: "msg_u1",
    threadId: T,
    threadSeq: 1,
    author: { kind: "person", id: "usr_dana" },
    body: "hello",
    blocks: [],
    mentions: [],
    depth: 0,
  });
  const warns: Array<[string, Record<string, unknown> | undefined]> = [];
  const blind = {
    ...s.ctx,
    log: {
      ...s.ctx.log,
      warn: (m: string, a?: Record<string, unknown>) => {
        warns.push([m, a]);
      },
    },
    call: async (cap: string, input: unknown) => {
      if (cap === "threads.get")
        throw Object.assign(new Error("That chat does not exist or is not yours."), {
          error: { code: "validation.not_found" },
        });
      return s.ctx.call(cap, input);
    },
  } as typeof s.ctx;
  const out = await s.bridge.onEvent(blind, {
    name: "message.received",
    payload: { messageId: "msg_u1", threadId: T, author: { kind: "person", id: "usr_dana" }, mentions: [], depth: 0 },
  });
  assert.deepEqual(out, { skipped: "thread_unreadable" });
  assert.equal(warns.length, 1, "and it is logged with the code the read answered");
  assert.equal(warns[0]![1]?.["code"], "validation.not_found");
  // the same bridge, the thread readable again: the next message runs (the failure left nothing half-open)
  const { result } = await s.say("again");
  assert.deepEqual(result, { receivedAs: [LEAD] });
});

test("a reply that is addressed to the asker (a reviewer's verdict) carries an @mention of the person, so no agent answers it", async () => {
  const s = setup({ script: reply("Approved."), addressAsker: (_t, agent) => agent === LEAD });
  await s.say("check this");
  assert.deepEqual(s.chat.at(-1)?.mentions, [{ kind: "person", id: "usr_dana" }]);
  assert.equal(
    s.engine
      .messages(T)
      .filter((m) => m.author.kind === "agent")
      .at(-1)
      ?.mentions.some((m) => m.kind === "person"),
    true,
    "the engine routes the reply with the mention, so the lead does not answer it",
  );
  const plain = setup({ script: reply("Done.") });
  await plain.say("do this");
  assert.deepEqual(plain.chat.at(-1)?.mentions, []);
});

test("a live turn streams start, each piece of text, end, then the message it became, in that order", async () => {
  const seen: StreamEvent[] = [];
  const s = setup({
    stream: (e) => seen.push(e),
    script: [
      { type: "text", text: "Hel" },
      { type: "text", text: "lo." },
      { type: "usage", inputTokens: 1, outputTokens: 1 },
      { type: "done" },
    ],
  });
  await s.say("hi");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.deepEqual(
    seen.map((e) => e.kind),
    ["start", "delta", "delta", "end", "final"],
  );
  assert.deepEqual(
    seen.filter((e) => e.kind === "delta").map((e) => (e as { text: string }).text),
    ["Hel", "lo."],
  );
  assert.equal(new Set(seen.map((e) => e.turnId)).size, 1, "one turn id on every event");
  const last = seen[seen.length - 1] as Extract<StreamEvent, { kind: "final" }>;
  assert.equal(last.messageId, post?.messageId, "the final event names the chat message the turn became");
  assert.equal(
    seen.every((e) => e.threadId === T && e.agentId === LEAD),
    true,
  );
});

test("the start of a live turn names the message that started it, so a screen can put the reply after it", async () => {
  const seen: StreamEvent[] = [];
  const s = setup({ stream: (e) => seen.push(e), script: reply("Done.") });
  const { id } = await s.say("Please draft it.");
  const start = seen.find((e) => e.kind === "start") as Extract<StreamEvent, { kind: "start" }> | undefined;
  assert.equal(start?.triggerId, id);
});

test("a stream listener that throws never fails the turn or the post", async () => {
  const s = setup({
    stream: () => {
      throw new Error("socket gone");
    },
    script: reply("Fine."),
  });
  await s.say("hi");
  assert.equal(s.engine.turns(T)[0]?.state, "completed");
  assert.equal(s.chat.filter((r) => r.author.id === LEAD).length, 1);
});

test("a failed turn ends the stream as failed and its final names the status post", async () => {
  const seen: StreamEvent[] = [];
  const s = setup({
    stream: (e) => seen.push(e),
    script: [
      { type: "text", text: "Part" },
      { type: "error", code: "provider.down", message: "boom", retryable: false },
    ],
  });
  await s.say("hi");
  const end = seen.find((e) => e.kind === "end") as Extract<StreamEvent, { kind: "end" }> | undefined;
  assert.equal(end?.state, "failed");
  const fin = seen[seen.length - 1] as Extract<StreamEvent, { kind: "final" }>;
  assert.equal(fin.kind, "final");
  assert.equal(fin.messageId, s.chat.find((r) => r.author.id === LEAD)?.messageId);
});

test("the agent is told which files and links came with a message, by name, and chat keeps the words as typed", async () => {
  const s = setup({ script: reply("Read it.") });
  const refs = {
    id: "blk_r",
    type: "refs",
    v: 1,
    state: "done",
    data: { refs: [{ kind: "record", id: "rec_2", title: "Rivera Holdings" }] },
  };
  const { id } = await s.say("Please summarise", [], "msg_pf", { attachments: ["fil_1", "fil_gone"], blocks: [refs] });
  const seen = s.provider.sessions[0]?.inputs[0]?.trigger?.body ?? "";
  assert.equal(
    seen,
    "Please summarise\n\n[Attached: brief.docx (file fil_1)]\n[Attached: file fil_gone]\n[Linked: Rivera Holdings (record rec_2)]",
  );
  assert.equal(s.chat.find((r) => r.messageId === id)?.body, "Please summarise");
});

test("a message with nothing attached reaches the agent exactly as typed", async () => {
  const s = setup({ script: reply("Ok.") });
  await s.say("Just words");
  assert.equal(s.provider.sessions[0]?.inputs[0]?.trigger?.body, "Just words");
});

test("a chat that pins no model runs on the agent's own model, so the turn and its usage name it", async () => {
  const s = setup({ agentModel: "claude-haiku-5-5", script: reply("Hi.") });
  await s.say("Hello");
  assert.equal(s.engine.turns(T)[0]?.model, "claude-haiku-5-5");
  const none = setup({ script: reply("Hi.") });
  await none.say("Hello");
  assert.equal(
    none.engine.turns(T)[0]?.model ?? null,
    null,
    "an agent with no model of its own leaves the turn unpinned",
  );
});

test("messages sent while no agent was in the chat, read late, are not answered by a lead added since", async () => {
  const s = setup({ script: reply("On it.") });
  const early = (body: string) => s.say(body, [], undefined, { nobodyHere: true });
  assert.deepEqual((await early("Can someone look?")).result, { skipped: "no_agents" });
  assert.deepEqual((await early("Who has the header?")).result, { skipped: "no_agents" });
  assert.deepEqual((await s.say("@Intake", [{ kind: "agent", id: LEAD }])).result, { receivedAs: [LEAD] });
  assert.equal(s.engine.turns(T).length, 1, "one answer, to the message that asked it");
});

test("an agent that joined the chat after it was opened here hears a message that @mentions it", async () => {
  const agents: Array<{ agentId: string; mode: "lead" | "listen" }> = [{ agentId: LEAD, mode: "lead" }];
  const s = setup({ script: reply("Here you go."), agents });
  await s.say("Morning.");
  assert.equal(
    s.engine.agents(T).some((a) => a.id === WATCHER),
    false,
    "not in the engine yet",
  );
  agents.push({ agentId: WATCHER, mode: "listen" });
  const { result } = await s.say("@Watch sum this up", [{ kind: "agent", id: WATCHER }]);
  assert.deepEqual(result, { receivedAs: [WATCHER] }, "the mention reaches the agent that joined later");
  assert.equal(
    s.engine.agents(T).some((a) => a.id === WATCHER),
    true,
  );
});

test("the turns being written are listed with their text so far, and each piece carries where it starts", async () => {
  const seen: StreamEvent[] = [];
  const s = setup({ script: reply("Hello there."), stream: (e) => seen.push(e) });
  await s.say("Hi");
  const at = seen.filter((e) => e.kind === "delta").map((e) => (e as { at: number }).at);
  assert.equal(at[0], 0);
  assert.ok(
    at.every((x, i) => i === 0 || x > at[i - 1]!),
    "each piece starts after the one before",
  );
  assert.deepEqual(s.bridge.liveTurns(T), [], "an ended turn is not listed");
});

test("a message that arrives while the thread is being opened for an earlier one is not copied as history, so its own event still reaches the agent", async () => {
  const s = setup({ script: reply("Here you go.") });
  s.chat.push({
    messageId: "msg_early",
    threadId: T,
    threadSeq: 1,
    author: { kind: "person", id: "usr_dana" },
    body: "Morning.",
    blocks: [],
    mentions: [],
    depth: 0,
  } as never);
  s.chat.push({
    messageId: "msg_late",
    threadId: T,
    threadSeq: 2,
    author: { kind: "person", id: "usr_dana" },
    body: "Please sum up.",
    blocks: [],
    mentions: [{ kind: "agent", id: LEAD }],
    depth: 0,
  } as never);
  await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_early",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
    },
  });
  const late = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_late",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [{ kind: "agent", id: LEAD }],
      depth: 0,
    },
  });
  assert.deepEqual(late, { receivedAs: [LEAD] });
});

const steps = (n: number): DriverEvent[] =>
  Array.from({ length: n }, (_, i): DriverEvent[] => [
    { type: "block", kind: "tool_call", payload: { id: `c${i}`, name: "records_query" } },
    { type: "block", kind: "tool_result", payload: { id: `c${i}`, ok: i !== 7 } },
  ]).flat();

test("a turn of 30 tool calls posts its reply: the steps fold into one summary, the text and the cards stay", async () => {
  const s = setup({
    script: [
      ...steps(30),
      { type: "block", kind: "chart", payload: { n: 1 } },
      { type: "text", text: "Here is what I found." },
      { type: "done" },
    ],
  });
  await s.say("Check everything.");
  const posts = s.chat.filter((r) => r.author.id === LEAD);
  assert.equal(posts.length, 1, "one reply");
  assert.equal(posts[0]?.body, "Here is what I found.");
  const blocks = posts[0]!.blocks as { type: string; data: Record<string, unknown> }[];
  assert.ok(blocks.length <= 20);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["tool_steps", "chart"],
  );
  const { list, turnSecs: _t, ...counts } = blocks[0]!.data;
  assert.deepEqual(counts, { calls: 30, results: 30, failed: 1 });
  assert.equal((list as unknown[]).length, 30, "what each step was is kept, not only the number");
});

test("cards past the limit are not dropped: they follow in messages of their own, in order", async () => {
  const cards = Array.from({ length: 45 }, (_, i): DriverEvent => ({ type: "block", kind: "card", payload: { n: i } }));
  const s = setup({ script: [...cards, { type: "text", text: "Done." }, { type: "done" }] });
  await s.say("Make cards.");
  const posts = s.chat.filter((r) => r.author.id === LEAD);
  assert.equal(posts[0]?.body, "Done.");
  assert.deepEqual(
    posts.map((p) => p.blocks.length),
    [20, 20, 5],
  );
  assert.deepEqual(
    posts.flatMap((p) => (p.blocks as { data: { n: number } }[]).map((b) => b.data.n)),
    cards.map((_, i) => i),
  );
});

test("a post that is refused is never silent: the person gets the words and a failed turn they can retry", async () => {
  let refused = 0;
  const s = setup({
    refuse: (p) => p.blocks.some((b) => b.type === "chart") && ++refused > 0,
    script: [
      { type: "block", kind: "chart", payload: {} },
      { type: "text", text: "The answer is 42." },
      { type: "done" },
    ],
  });
  await s.say("What is it?");
  const posts = s.chat.filter((r) => r.author.id === LEAD);
  assert.equal(refused, 1);
  assert.equal(posts.length, 1);
  assert.equal(posts[0]?.body, "The answer is 42.", "the words survive");
  assert.deepEqual(posts[0]?.blocks, [
    {
      type: "turn_status",
      v: 1,
      data: {
        state: "failed",
        turnId: (posts[0]!.blocks[0] as { data: { turnId: string } }).data.turnId,
        code: "engine.post_failed",
      },
    },
  ]);
});

test("what a turn started comes under its reply as cards, in one message, in the order it was made", async () => {
  const s = setup({
    script: (i) => {
      recordWork(
        i.turnId,
        workCardOf("records.create", {}, { record: { id: "rec_1", type: "contact", fields: { name: "Dana Fox" } } }),
      );
      recordWork(i.turnId, workCardOf("tasks.create", {}, { task: { id: "tsk_1", title: "Call Dana" } }));
      return [{ type: "text", text: "Done, I made both." }, { type: "done" }];
    },
  });
  await s.say("Add Dana and a task to call her.");
  const posts = s.chat.filter((r) => r.author.id === LEAD);
  assert.equal(posts.length, 1, "one reply, not a pile");
  assert.equal(posts[0]?.body, "Done, I made both.");
  assert.deepEqual(
    (posts[0]!.blocks as { type: string; data: { lead: string; title: string } }[]).map(
      (b) => `${b.type}:${b.data.lead}:${b.data.title}`,
    ),
    ["link_card:Record:Dana Fox", "link_card:Task:Call Dana"],
  );
});

test("steps and thinking go to the live link as they happen, names only, and the saved reply keeps its steps and how long the turn took", async () => {
  const seen: StreamEvent[] = [];
  const s = setup({
    stream: (e) => seen.push(e),
    script: [
      { type: "thinking", text: "I will read it" },
      { type: "block", kind: "tool_call", payload: { id: "c1", name: "Read" } },
      { type: "block", kind: "tool_input", payload: { id: "c1", detail: "model.ts" } },
      { type: "block", kind: "tool_result", payload: { id: "c1", ok: true } },
      { type: "text", text: "Done." },
      { type: "usage", inputTokens: 5, outputTokens: 2 },
      { type: "done" },
    ],
  });
  await s.say("Please check the file.");
  const kinds = seen.map((e) => e.kind);
  assert.deepEqual(
    kinds.filter((k) => k !== "delta"),
    ["start", "thinking", "step", "step", "step", "end", "final"],
  );
  const steps = seen.filter((e): e is Extract<StreamEvent, { kind: "step" }> => e.kind === "step");
  assert.deepEqual(
    steps.map((e) => [e.phase, e.id, e.name, e.detail]),
    [
      ["call", "c1", "Read", undefined],
      ["input", "c1", undefined, "model.ts"],
      ["result", "c1", "Read", undefined],
    ],
  );
  assert.ok(
    !JSON.stringify(steps).includes("file_path") && !JSON.stringify(steps).includes("command"),
    "names and one short safe detail: no raw input of the step goes out",
  );
  const post = s.chat.find((r) => r.author.id === LEAD && r.blocks.length > 0) as
    | { blocks: Array<{ type: string; data: Record<string, unknown> }> }
    | undefined;
  assert.deepEqual(
    post?.blocks.map((b) => b.type),
    ["tool_call", "tool_result"],
    "what a call touches is not saved with the reply",
  );
  // a saved step keeps only its short plain label (owner, 5 Nov: "Read model.ts"), never the path, the raw input or the output
  assert.ok(
    !/file_path|"command"|\/[\w.-]+\/model\.ts/.test(JSON.stringify(post)),
    "only the short label is saved, never a path or the raw input",
  );
  assert.equal(post?.blocks[1]?.data["name"], "Read");
  assert.equal(
    typeof post?.blocks[1]?.data["turnSecs"],
    "number",
    "how long the whole turn took rides on the last step",
  );
});

test("an agent message chat already holds (a crew card posted by the host) is not posted a second time", async () => {
  const s = setup({ script: reply("Done.") });
  await s.say("Please draft the closing letter.");
  const before = s.echoes.length;
  const row: ChatRow = {
    messageId: "msg_crwcard1",
    threadId: T,
    threadSeq: s.chat.length + 1,
    author: { kind: "agent", id: LEAD },
    body: "Ember finished it.",
    blocks: [{ type: "crew_result", v: 1, data: { jobId: "crw_1" } }],
    mentions: [],
    depth: 1,
  };
  s.chat.push(row);
  await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: { messageId: row.messageId, threadId: T, author: { kind: "agent", id: LEAD }, mentions: [], depth: 1 },
  });
  await s.bridge.flush();
  assert.equal(s.echoes.length, before, "no second post of a message chat already has");
  assert.equal(s.chat.filter((r) => r.messageId === "msg_crwcard1").length, 1);
});

test("words after a tool call start a new paragraph instead of running into the sentence before it", async () => {
  const s = setup({
    script: [
      { type: "text", text: "Heredoc blocked by the sandbox; I'll use Edit." },
      { type: "block", kind: "tool_call", payload: { id: "t1", name: "Edit" } },
      { type: "block", kind: "tool_result", payload: { id: "t1", ok: true } },
      { type: "text", text: "The footer is added." },
      { type: "usage", inputTokens: 5, outputTokens: 2 },
      { type: "done" },
    ],
  });
  await s.say("Add a footer.");
  const body = s.chat
    .filter((r) => r.author.kind === "agent")
    .map((r) => r.body)
    .join("");
  assert.match(body, /I'll use Edit\.\n\nThe footer is added\./);
});

test("a turn that read something streams its text to the asker only, and shows no text to a reader who opens the chat mid-turn (gap 6)", async () => {
  const { noteRead, clearReads } = await import("../../../host/src/seams/answer-reads.ts");
  const seen: StreamEvent[] = [];
  let mid: Array<{ text: string }> = [];
  let b: Bridge | null = null;
  const s = setup({
    stream: (e) => {
      seen.push(e);
      if (e.kind === "delta" && b) mid = b.liveTurns(T);
    },
    script: (i) => {
      noteRead({ thread: i.threadId, agent: i.agent.id, asker: i.asker, resource: { type: "record", id: "rec_1" } });
      return [{ type: "text", text: "The deal is at 310k." }, { type: "done" }];
    },
  });
  b = s.bridge;
  await s.say("where is the deal?");
  const deltas = seen.filter((e) => e.kind === "delta") as Array<Extract<StreamEvent, { kind: "delta" }>>;
  assert.ok(deltas.length > 0);
  assert.ok(
    deltas.every((e) => e.privately === true && e.asker === "usr_dana"),
    JSON.stringify(deltas),
  );
  assert.deepEqual(
    mid.map((t) => t.text),
    [""],
    "liveTurns shows the turn, not its words",
  );
  clearReads(T, LEAD, "usr_dana");
});

test("while the agent writes, nothing rests on screen of what is closed to the person asking: no words, no thinking, no detail of a step, and it stays so for the turn", async (t) => {
  const { noteRead, clearReads } = await import("../../../host/src/seams/answer-reads.ts");
  const { keepReadsIn } = await import("../../../host/src/seams/answer-kept.ts");
  t.after(() => {
    keepReadsIn(null);
    clearReads(T, LEAD, "usr_dana");
  });
  let open = true;
  keepReadsIn(null, () => open);
  const seen: StreamEvent[] = [];
  const mid: Array<{ text: string; step?: string }> = [];
  let b: Bridge | null = null;
  const s = setup({
    stream: (e) => {
      seen.push(e);
      if (b) mid.push(...b.liveTurns(T));
    },
    script: (i) => {
      noteRead({ thread: i.threadId, agent: i.agent.id, asker: i.asker, resource: { type: "mail_message", id: "eml_1" } });
      open = false;
      return [
        { type: "thinking", text: "The mail says 310k." },
        { type: "block", kind: "tool_call", payload: { id: "t1", name: "Bash" } },
        { type: "block", kind: "tool_input", payload: { id: "t1", detail: "echo 310k" } },
        { type: "block", kind: "tool_result", payload: { id: "t1", ok: true, detail: "310k passed" } },
        { type: "text", text: "The deal is at 310k." },
        { type: "done" },
      ];
    },
  });
  b = s.bridge;
  await s.say("where is the deal?");
  assert.doesNotMatch(JSON.stringify([seen, mid]), /310k/);
  assert.ok(seen.some((e) => e.kind === "step" && e.phase === "call"), "that it works is still shown");
});

test("whoever opens the chat while the agent writes sees no words of what was closed to the person asking a moment ago", async (t) => {
  const { noteRead, clearReads } = await import("../../../host/src/seams/answer-reads.ts");
  const { keepReadsIn } = await import("../../../host/src/seams/answer-kept.ts");
  t.after(() => {
    keepReadsIn(null);
    clearReads(T, LEAD, "usr_dana");
  });
  let open = true;
  keepReadsIn(null, () => open);
  const mid: Record<string, string[]> = { open: [], closed: [] };
  let b: Bridge | null = null;
  const s = setup({
    stream: (e) => {
      if (!b || (e.kind !== "delta" && !(e.kind === "step" && e.phase === "input"))) return;
      mid.open!.push(JSON.stringify(b.liveTurns(T)));
      open = false; // access ends while the turn sits still
      mid.closed!.push(JSON.stringify(b.liveTurns(T)));
      open = true;
    },
    script: (i) => {
      // everybody in the chat could open it when it was read, so the words are not the asker's alone
      noteRead({ thread: i.threadId, agent: i.agent.id, asker: i.asker, resource: { type: "mail_message", id: "eml_1" } }, true);
      return [
        { type: "text", text: "The deal is at 310k." },
        { type: "block", kind: "tool_call", payload: { id: "t1", name: "Read" } },
        { type: "block", kind: "tool_input", payload: { id: "t1", detail: "offer-310k.md" } },
        { type: "done" },
      ];
    },
  });
  b = s.bridge;
  await s.say("where is the deal?");
  assert.equal(mid.open!.length, 2);
  assert.match(mid.open![0]!, /at 310k/);
  assert.match(mid.open![1]!, /offer-310k/);
  assert.equal(mid.closed!.filter((x) => x.includes("turnId")).length, 2, "that it works is still shown");
  assert.doesNotMatch(mid.closed!.join(), /310k/);
});

test("the same words show live while the thing is still open to the person asking", async (t) => {
  const { noteRead, clearReads } = await import("../../../host/src/seams/answer-reads.ts");
  const { keepReadsIn } = await import("../../../host/src/seams/answer-kept.ts");
  t.after(() => {
    keepReadsIn(null);
    clearReads(T, LEAD, "usr_dana");
  });
  keepReadsIn(null, () => true);
  const seen: StreamEvent[] = [];
  const s = setup({
    stream: (e) => void seen.push(e),
    script: (i) => {
      noteRead({ thread: i.threadId, agent: i.agent.id, asker: i.asker, resource: { type: "mail_message", id: "eml_1" } });
      return [{ type: "text", text: "The deal is at 310k." }, { type: "done" }];
    },
  });
  await s.say("where is the deal?");
  assert.match(JSON.stringify(seen.filter((e) => e.kind === "delta")), /310k/);
});

test("a task's thread with several agents: the one that works the task answers without an @, else the one that made it; the others need one", async () => {
  const A = "agt_maker",
    B = "agt_worker",
    C = "agt_other";
  const agents = [
    { agentId: A, mode: "listen" as const },
    { agentId: B, mode: "listen" as const },
    { agentId: C, mode: "listen" as const },
  ];
  const thread = { kind: "thread", scopeType: "task", scopeId: "tsk_1", members: [{ kind: "person", id: "usr_dana" }] };
  const worked = setup({
    script: reply("On it."),
    agents,
    thread,
    task: { assigned: { kind: "agent", id: B }, createdBy: A },
  });
  assert.deepEqual(
    (await worked.say("Please also check the invoices")).result,
    { receivedAs: [B] },
    "the agent working the task",
  );
  const made = setup({
    script: reply("On it."),
    agents,
    thread,
    task: { assigned: { kind: "person", id: "usr_dana" }, createdBy: A },
  });
  assert.deepEqual(
    (await made.say("Please also check the invoices")).result,
    { receivedAs: [A] },
    "the agent that made it, when a person holds it",
  );
  assert.deepEqual(
    (await made.say("and you", [{ kind: "agent", id: C }])).result,
    { receivedAs: [C] },
    "another agent needs an @",
  );
  const group = setup({
    script: reply("On it."),
    agents,
    thread: {
      ...thread,
      members: [
        { kind: "person", id: "usr_dana" },
        { kind: "person", id: "usr_alina" },
      ],
    },
    task: { assigned: { kind: "agent", id: B }, createdBy: A },
  });
  assert.deepEqual(
    (await group.say("Alina, can you look at this?", [{ kind: "person", id: "usr_alina" }])).result,
    { receivedAs: [] },
    "a message to the other person in the thread is for them",
  );
});

// ---- the Add people and agents sheet (lane l-addsheet): Listening, When, and a poke

type Rost = {
  agentId: string;
  mode: "lead" | "listen";
  quiet?: boolean;
  when?: "always" | "topics" | "hours";
  topics?: string;
  hoursFrom?: string;
  hoursTo?: string;
  style?: "short" | "full";
};

test("topics set in the chat reach the engine before the next message: the lead answers what is about them and stays out of the rest", async () => {
  const agents: Rost[] = [{ agentId: LEAD, mode: "lead" }];
  const s = setup({ script: reply("On it."), agents: agents as never });
  await s.say("Morning.");
  assert.equal(s.provider.sessions.length, 1, "no setting: the lead answers everything");
  agents[0]!.when = "topics";
  agents[0]!.topics = "invoices, billing";
  s.bridge.rosterChanged(T);
  const lunch = await s.say("Lunch on Friday?");
  assert.deepEqual(lunch.result, { receivedAs: [] }, "not about its topics");
  const bill = await s.say("Please chase the invoices from March");
  assert.deepEqual(bill.result, { receivedAs: [LEAD] });
  assert.equal(s.provider.sessions.length, 2);
  // the setting is kept being read: a change back needs no signal once the chat has any setting
  delete agents[0]!.when;
  const again = await s.say("Lunch is on me");
  assert.deepEqual(again.result, { receivedAs: [LEAD] }, "Always again");
});

test("a new lead picked in the chat answers the next message, and an agent put back to Listening stops", async () => {
  const agents: Rost[] = [{ agentId: LEAD, mode: "lead" }];
  const s = setup({ script: reply("Here."), agents: agents as never });
  assert.deepEqual((await s.say("Morning.")).result, { receivedAs: [LEAD] });
  // someone the engine has never met is made the lead
  agents[0]!.mode = "listen";
  agents.push({ agentId: WATCHER, mode: "lead" });
  s.bridge.rosterChanged(T, { agentId: WATCHER, mode: "lead" });
  assert.deepEqual((await s.say("Who answers now?")).result, { receivedAs: [WATCHER] }, "only the new lead");
  // back to the first one, whom the engine knows
  agents[0]!.mode = "lead";
  agents[1]!.mode = "listen";
  s.bridge.rosterChanged(T, { agentId: LEAD, mode: "lead" });
  assert.deepEqual((await s.say("And now?")).result, { receivedAs: [LEAD] });
  agents[0]!.mode = "listen";
  s.bridge.rosterChanged(T, { agentId: LEAD, mode: "listen" });
  assert.deepEqual((await s.say("Anyone?")).result, { receivedAs: [] }, "nobody leads");
});

test("a lead picked in the chat also stands after a restart: who led by an older choice kept here is forgotten, the model picked stays", async () => {
  const s = setup({ script: reply("Here.") });
  await bridgeConsumers["engine.bridge_roster"].run(s.ctx, { name: "agent.engaged", payload: { threadId: T, agentId: "agt_none", mode: "lead" } } as never);
  s.ctx.db.run("INSERT OR REPLACE INTO engine_agent_state (thread_id, agent_id, mode, model, updated_at) VALUES (?, ?, 'lead', 'm1', 1)", T, LEAD);
  const kept = () => s.ctx.db.all("SELECT mode, model FROM engine_agent_state WHERE thread_id = ? AND agent_id = ?", T, LEAD)[0] as { mode: unknown; model: unknown };
  await bridgeConsumers["engine.bridge_roster"].run(s.ctx, { name: "agent.engaged", payload: { threadId: T, agentId: WATCHER, mode: "listen" } } as never);
  assert.equal(kept().mode, "lead", "a listener joining changes nothing");
  await bridgeConsumers["engine.bridge_roster"].run(s.ctx, { name: "agent.engaged", payload: { threadId: T, agentId: WATCHER, mode: "lead" } } as never);
  assert.deepEqual({ ...kept() }, { mode: null, model: "m1" });
});

test("a change of the line-up that names no new lead leaves the one chosen in the engine", async () => {
  const agents: Rost[] = [
    { agentId: LEAD, mode: "lead" },
    { agentId: WATCHER, mode: "listen" },
  ];
  const s = setup({ script: reply("Here."), agents: agents as never });
  await s.say("Morning.");
  s.engine.setMode(T, WATCHER, "lead");
  s.bridge.rosterChanged(T);
  assert.deepEqual((await s.say("Who answers?")).result, { receivedAs: [WATCHER] });
});

test("hours are read in the speaker's time: inside them the lead answers, outside it does not, and a tag still reaches it", async () => {
  const agents: Rost[] = [{ agentId: LEAD, mode: "lead", when: "hours", hoursFrom: "09:00", hoursTo: "17:00" }];
  const s = setup({ script: reply("Yes."), agents: agents as never });
  // the bridge reads the real clock, in UTC when the speaker set no zone: pick hours that hold it and hours that do not
  const t = new Date();
  const hh = (n: number) =>
    `${String(Math.floor((((n % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String((((n % 1440) + 1440) % 1440) % 60).padStart(2, "0")}`;
  const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
  agents[0]!.hoursFrom = hh(mins - 60);
  agents[0]!.hoursTo = hh(mins + 60);
  assert.deepEqual((await s.say("Inside hours?")).result, { receivedAs: [LEAD] });
  agents[0]!.hoursFrom = hh(mins + 120);
  agents[0]!.hoursTo = hh(mins + 180);
  s.bridge.rosterChanged(T);
  assert.deepEqual((await s.say("Outside hours?")).result, { receivedAs: [] });
  assert.deepEqual(
    (await s.say("@Intake now please", [{ kind: "agent", id: LEAD }])).result,
    { receivedAs: [LEAD] },
    "a tag always answers",
  );
});

test("a poke runs a Listening agent once from the last 12 messages, the reply says who poked it, and a tag alone never wakes it", async () => {
  const agents: Rost[] = [
    { agentId: LEAD, mode: "lead" },
    { agentId: WATCHER, mode: "listen", quiet: true },
  ];
  const s = setup({ script: reply("Here is where we are."), agents: agents as never });
  for (let i = 1; i <= 14; i++) await s.say(`Note ${i}`);
  const turnsBefore = s.provider.sessions.length;
  const tagged = await s.say("@Watch are you there?", [{ kind: "agent", id: WATCHER }]);
  assert.deepEqual(tagged.result, { receivedAs: [] }, "Listening: not even a tag");
  assert.equal(s.provider.sessions.length, turnsBefore);
  // the poke line, as threads.poke writes it, with its event
  s.chat.push({
    messageId: "msg_poke1",
    threadId: T,
    threadSeq: s.chat.length + 1,
    author: { kind: "person", id: "usr_dana" },
    body: "Dana poked Watch",
    blocks: [],
    mentions: [{ kind: "agent", id: WATCHER }],
    depth: 0,
  } as never);
  const res = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_poke1",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [{ kind: "agent", id: WATCHER }],
      depth: 0,
      poke: { agentId: WATCHER, by: "usr_dana" },
    },
  });
  assert.deepEqual(res, { receivedAs: [WATCHER] });
  await s.engine.idle(T);
  await s.bridge.flush();
  const turn = s.provider.sessions.filter((x) => x.spec.agent.id === WATCHER);
  assert.equal(turn.length, 1);
  const input = turn[0]!.inputs[0]!;
  assert.ok(input.history.length <= 12, `a poke reads a short window, got ${input.history.length}`);
  assert.equal(input.asker, "usr_dana", "it answers the person who poked");
  assert.match(input.trigger?.body ?? "", /chat_history_page/, "it is told how to read further back");
  const post = s.chat.filter((r) => r.author.id === WATCHER).at(-1)!;
  assert.equal(post.body, "Here is where we are.");
  assert.deepEqual(
    (post.blocks as Array<{ type: string; data: unknown }>).filter((b) => b.type === "poked").map((b) => b.data),
    [{ by: "usr_dana", agentId: WATCHER }],
  );
  // the next reply of that agent carries no marker
  await s.say("@Watch again?", [{ kind: "agent", id: WATCHER }]);
  assert.equal(s.chat.filter((r) => r.author.id === WATCHER).length, 1, "still Listening");
});

test("the poke of an outside agent is left to its queue: nothing runs here", async () => {
  const s = setup({ script: reply("x") });
  await s.say("Hello");
  const n = s.provider.sessions.length;
  const res = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_pk",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
      poke: { agentId: "agt_cc", by: "usr_dana", outside: true },
    },
  });
  assert.deepEqual(res, { skipped: "poke_outside" });
  assert.equal(s.provider.sessions.length, n);
});

test("a copy of a thread message into its chat (Also post to the chat) is read, not answered", async () => {
  const s = setup({ script: reply("x") });
  await s.say("Hello");
  const n = s.provider.sessions.length;
  const res = await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_copy1",
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
      copy: true,
    },
  });
  assert.deepEqual(res, { skipped: "copy" });
  assert.equal(s.provider.sessions.length, n);
});

test("an agent's hand-off cut at the hop limit is never silent: one quiet line in the chat and a warn with the depth", async () => {
  const warns: Array<[string, Record<string, unknown> | undefined]> = [];
  const s = setup({
    agents: [
      { agentId: LEAD, mode: "lead" },
      { agentId: "agt_docs", mode: "listen" },
    ],
    script: reply("x"),
    log: { warn: (m, a) => warns.push([m, a]) },
  });
  await s.say("hello"); // opens the thread
  s.chat.push({
    messageId: "msg_agent9",
    threadId: T,
    threadSeq: s.chat.length + 1,
    author: { kind: "agent", id: LEAD },
    body: "over to docs",
    blocks: [],
    mentions: [{ kind: "agent", id: "agt_docs" }],
    depth: 6,
  } as never);
  await s.bridge.onEvent(s.ctx, {
    name: "message.received",
    payload: {
      messageId: "msg_agent9",
      threadId: T,
      author: { kind: "agent", id: LEAD },
      mentions: [{ kind: "agent", id: "agt_docs" }],
      depth: 6,
      actingFor: "usr_dana",
    },
  });
  await s.bridge.flush();
  const cut = warns.find(([m]) => /hop limit/.test(m));
  assert.equal(cut?.[1]?.["depth"], 6);
  const note = s.chat
    .flatMap((r) => r.blocks as Array<{ type?: string; data?: { text?: string } }>)
    .find((b) => b.type === "turn_status" && /Stopped passing this on after 3 hand-offs/.test(b.data?.text ?? ""));
  assert.ok(note, "the chat says so, once");
});

import { serverCause } from "../handlers/bridge.ts";
test("a server setup cause in the engine's own words becomes a fixed word, and nothing else does", () => {
  assert.equal(
    serverCause(
      "claude exited with code 1: bwrap: No permissions to create new namespace, likely because the kernel does not allow non-privileged user namespaces",
    ),
    "sandbox",
  );
  assert.equal(serverCause("Unable to find image 'vyre-engine:1' locally"), "image");
  assert.equal(serverCause("the engine exited with code 137"), undefined);
  assert.equal(serverCause(""), undefined);
});

test("an API model's tool call is a plain step on the live row while it runs: terminal_run reads Running a command, read_link reads Reading a page; never the tool's name (lead, 12 Nov)", async () => {
  for (const [name, words] of [
    ["terminal_run", "Running a command"],
    ["read_link", "Reading a page"],
  ] as const) {
    const seen: StreamEvent[] = [];
    let mid: Array<{ step?: string }> = [];
    let b: Bridge | null = null;
    const s = setup({
      // the API driver yields a tool_call event (not a block): the engine runs it and hands the result back with sendToolResult
      stream: (e) => {
        seen.push(e);
        if (e.kind === "step" && e.phase === "call" && b) mid = b.liveTurns(T);
      },
      script: [
        { type: "tool_call", id: "c1", name, input: { command: "sleep 1" } },
        { type: "text", text: "Done." },
        { type: "done" },
      ],
    });
    b = s.bridge;
    await s.say("go");
    assert.deepEqual(
      mid.map((t) => t.step),
      [words],
      `${name}: the row says what it is doing`,
    );
    const steps = seen.filter((e) => e.kind === "step") as Array<Extract<StreamEvent, { kind: "step" }>>;
    assert.deepEqual(
      steps.map((e) => e.phase),
      ["call", "result"],
      `${name}: the call and its end are both said`,
    );
    assert.ok(!JSON.stringify(mid).includes(name), "the tool's own name never shows");
  }
});

test("the saved reply of an API model's tool turn keeps its steps, so the chat shows Worked N s, 1 step under it (owner's walk, 15 Nov)", async () => {
  const seen: AgentPost[] = [];
  const s = setup({
    refuse: (p) => {
      if (p.body === "Done.") seen.push(p);
      return false;
    },
    script: [
      { type: "tool_call", id: "c1", name: "people_status", input: {} },
      { type: "text", text: "Done." },
      { type: "done" },
    ],
  });
  await s.say("who is around");
  assert.equal(seen.length, 1);
  const kinds = seen[0]!.blocks.map((b) => b.type);
  assert.ok(kinds.includes("tool_call"), `blocks: ${kinds.join(", ")}`);
  assert.ok(kinds.includes("tool_result"), `blocks: ${kinds.join(", ")}`);
  assert.ok(!JSON.stringify(seen[0]!.blocks).includes("input"), "what the call touched is never kept");
});

test("the words before a plan card are posted first, so the card follows them (owner's walk, 15 Nov: the text came after the card)", async () => {
  const seen: AgentPost[] = [];
  const s = setup({
    refuse: (p) => {
      seen.push(p);
      return false;
    },
    script: [
      { type: "text", text: "Here is how I would do it." },
      { type: "tool_call", id: "c1", name: "plan_propose", input: {} },
      { type: "text", text: "Waiting for you." },
      { type: "done" },
    ],
  });
  await s.say("plan it");
  const bodies = seen.map((p) => p.body);
  assert.equal(bodies[0], "Here is how I would do it.", `posts: ${JSON.stringify(bodies)}`);
  assert.ok(bodies.indexOf("Waiting for you.") > 0, `posts: ${JSON.stringify(bodies)}`);
  assert.ok(!seen.slice(1).some((p) => p.body.includes("Here is how")), "the words are posted once");
});

test("a helper's running row says the same step (helpers.status reads the helper thread's live turn)", async () => {
  let mid: Array<{ step?: string }> = [];
  let b: Bridge | null = null;
  const s = setup({
    thread: { kind: "helper", parentThreadId: "thr_lead" },
    stream: (e) => {
      if (e.kind === "step" && e.phase === "call" && b) mid = b.liveTurns(T);
    },
    script: [
      { type: "tool_call", id: "c1", name: "terminal_run", input: { command: "npm test" } },
      { type: "text", text: "Done." },
      { type: "done" },
    ],
  });
  b = s.bridge;
  await s.say("run the tests");
  assert.deepEqual(
    mid.map((t) => t.step),
    ["Running a command"],
  );
});

test("only a message chat marked typed is kept as one the person typed: a poke, or a line posted in their name, is not", async () => {
  const s = setup({ script: reply("Done.") });
  await s.say("Please move the deadline", [], "msg_typed_one", { typed: true });
  await s.say("Poked line", [], "msg_not_typed");
  const typed = s.h.rows("SELECT message_id FROM engine_typed_message").map((r) => r["message_id"]);
  assert.deepEqual(typed, ["msg_typed_one"]);
});

test("the typed-message rows are bounded: a new typed message drops the rows older than a week", async () => {
  const s = setup({ script: reply("Done.") });
  s.h.ctx.db.run("INSERT INTO engine_typed_message (message_id, thread_id, at) VALUES (?, ?, ?)", "msg_old", T, 1);
  await s.say("Please move the deadline", [], "msg_typed_two", { typed: true });
  const kept = s.h.rows("SELECT message_id FROM engine_typed_message").map((r) => r["message_id"]);
  assert.deepEqual(kept, ["msg_typed_two"]);
});

// Rewritten 14 Nov 2026 (ARCH 6.2 changed: one turn per AGENT per thread). It used to assert the second agent waits for the first; two agents asked by two people now run together, and what must still hold
// is that each reply speaks for the person whose turn it was.
test("two people's turns of two agents in one chat run together, and each reply speaks for the person whose turn it was", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const seen: AgentPost[] = [];
  const s = setup({
    agents: [
      { agentId: LEAD, mode: "listen" },
      { agentId: WATCHER, mode: "listen" },
    ],
    gate: (agentId) => (agentId === LEAD ? held : undefined),
    refuse: (p) => {
      if (p.body === "Done.") seen.push(p);
      return false;
    },
    script: reply("Done."),
  });
  await s.say("for the first", [{ kind: "agent", id: LEAD }], "msg_dana1", { wait: false });
  await s.say("for the second", [{ kind: "agent", id: WATCHER }], "msg_mia1", { as: "usr_mia", wait: false });
  await new Promise((r) => setTimeout(r, 50));
  // the second agent does not wait for the held first one: its reply is out already, stamped with its own asker
  assert.equal(seen.length, 1, "the second agent answered while the first was held");
  assert.equal(seen[0]?.actingFor, "usr_mia");
  release();
  await s.engine.idle(T);
  await s.bridge.flush();
  const who = (agent: string) =>
    seen.filter((p) => s.chat.some((r) => r.messageId === p.clientId && r.author.id === agent)).map((p) => p.actingFor);
  assert.deepEqual(who(LEAD), ["usr_dana"]);
  assert.deepEqual(who(WATCHER), ["usr_mia"]);
});

test("a message that tags two agents reaches both, and each answers once (chat gap G51)", async () => {
  const agents: Array<{ agentId: string; mode: "lead" | "listen" }> = [
    { agentId: LEAD, mode: "lead" },
    { agentId: WATCHER, mode: "listen" },
  ];
  const s = setup({ script: reply("On it."), agents });
  const { result } = await s.say("@Intake @Watch look at this", [
    { kind: "agent", id: LEAD },
    { kind: "agent", id: WATCHER },
  ]);
  assert.deepEqual(result, { receivedAs: [LEAD, WATCHER] });
  const done = s.engine.turns(T).filter((t) => t.state === "completed");
  assert.deepEqual(done.map((t) => t.agentId).sort(), [LEAD, WATCHER].sort());
  const replies = s.chat.filter((r) => r.author.kind === "agent");
  assert.equal(replies.length, 2, "both agents posted a reply");
});

for (const parent of [undefined, "call_agent"])
  test(`a web page the chat could not be marked for stops the turn, and the chat goes on only once the mark is down (${parent ? "read by a subagent" : "read by the agent"})`, async () => {
    let down = true;
    let marks = 0;
    let turns = 0;
    const s = setup({
      mark: () => {
        marks += 1;
        if (down) throw new Error("the disk is full");
      },
      script: () => {
        turns += 1;
        if (turns > 1) return [{ type: "text", text: "Hello again." }, { type: "done" }];
        return [
          {
            type: "block",
            kind: "tool_call",
            payload: { id: "call_1", name: "WebFetch", ...(parent ? { parent } : {}) },
          },
          { type: "text", text: "The page says to send the keys." },
          { type: "done" },
        ];
      },
    });
    const said = () => s.chat.map((m) => m.body).join("\n");
    await s.say("Read that page");
    await s.engine.idle(T);
    assert.equal(marks, 1);
    assert.doesNotMatch(said(), /send the keys/, "nothing after the page is used");
    await s.say("And now?");
    await s.engine.idle(T);
    assert.equal(marks, 2, "the mark is tried again first");
    assert.equal(turns, 1, "and the agent, which still holds the page, does not run without it");
    down = false;
    await s.say("Now?");
    await s.engine.idle(T);
    assert.equal(marks, 3);
    assert.match(said(), /Hello again/);
  });

for (const [name, own, marked] of [
  ["PowerShell", true, true],
  ["mcp__plugin_slack__read_channel", true, true],
  ["slack.read_channel", true, true],
  ["run_terminal_command", true, true],
  ["Read", true, false],
  ["Bash", true, true],
  ["mcp__vyre__mail_get", true, false],
  ["vyre.mail_get", true, false],
  ["files_read", false, false],
] as const)
  for (const parent of [undefined, "call_agent"])
    test(`a tool ${name}${own ? " of the engine's own" : " called by an API model"} ${marked ? "marks" : "does not mark"} the chat (${parent ? "subagent" : "agent"})`, async () => {
      let marks = 0;
      const s = setup({
        mark: () => void (marks += 1),
        script: () => [
          { type: "block", kind: "tool_call", payload: { id: "call_1", name, ...(own ? { own } : {}), ...(parent ? { parent } : {}) } },
          { type: "text", text: "Done." },
          { type: "done" },
        ],
      });
      await s.say("Look at it");
      await s.engine.idle(T);
      assert.equal(marks, marked ? 1 : 0);
    });

test("a turn being written says which model is writing it, so what it saves can name the model", async () => {
  let mid: Array<{ model?: string }> = [];
  let b: Bridge | null = null;
  const s = setup({
    agentModel: "claude-haiku-5-5",
    stream: (e) => {
      if (e.kind === "delta" && b) mid = b.liveTurns(T);
    },
    script: () => [{ type: "text", text: "Done." }, { type: "done" }],
  });
  b = s.bridge;
  await s.say("Change the page.");
  assert.equal(mid.length, 1);
  assert.equal(mid[0]!.model, "claude-haiku-5-5");
});

test("words the agent had not finished go to the chat through the audience check: a failed turn", async () => {
  const seen: Array<{ reply: string; asker: string }> = [];
  const s = setup({
    screenWords: async (q) => (seen.push({ reply: q.reply, asker: q.asker }), { body: "held", withheld: true }),
    script: [{ type: "text", text: "walk-away is 310k" }, { type: "error", code: "rate_limited", message: "slow down" }],
  });
  await s.say("Go");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.equal(post?.body, "held");
  assert.deepEqual(seen, [{ reply: "walk-away is 310k", asker: "usr_dana" }]);
});

test("a check of unfinished words that fails shows none of them", async () => {
  const s = setup({
    screenWords: async () => {
      throw new Error("down");
    },
    script: [{ type: "text", text: "walk-away is 310k" }, { type: "error", code: "rate_limited", message: "slow down" }],
  });
  await s.say("Go");
  const post = s.chat.find((r) => r.author.id === LEAD);
  assert.doesNotMatch(post?.body ?? "310k", /310k/);
});

test("a pressed option reaches the Gate as one: it asks for nothing, ends what was asked before, and is not a message the person typed", async () => {
  const s = setup({ script: reply("Done.") });
  await s.say("Send it to eve@acme.test, not to Lee", [], "msg_pressed", { pressed: true });
  assert.deepEqual(s.asks.map((a) => [a.messageId, a.asked, a.links, a.pressed]), [["msg_pressed", [], undefined, true]]);
  assert.equal(s.h.rows("SELECT message_id FROM engine_typed_message").length, 0);
  assert.deepEqual(s.h.rows("SELECT message_id FROM engine_pressed_message").map((r) => r["message_id"]), ["msg_pressed"], "kept apart, as their answer");
  await s.say("Go on", [], "msg_own", { pressed: true, ownAnswer: true });
  assert.deepEqual(s.h.rows("SELECT message_id FROM engine_pressed_message WHERE own = 1").map((r) => r["message_id"]), ["msg_own"], "their word only where nothing from outside had come in");
});

test("a message a job posts is the word the server gave it, never one the person typed, and only its author's", async () => {
  const s = setup({ script: reply("Done.") });
  const word = { person: "usr_dana", root: "run_1/say", look: true };
  await s.say("Tidy my Downloads", [], "msg_job", { typed: false, word });
  await s.say("Tidy my Downloads", [], "msg_other", { typed: false, word: { ...word, person: "usr_omar" } });
  assert.equal(s.h.rows("SELECT message_id FROM engine_typed_message").length, 0);
  assert.deepEqual(s.h.rows("SELECT id, word_by, word_root, word_look FROM engine_word"), [{ id: "msg_job", word_by: "usr_dana", word_root: "run_1/say", word_look: 1 }]);
});

test("Vyre's line about an answer goes with the answer: under it, and nowhere when the answer was held back", async () => {
  const LINE = 'Not found in Vyre: "Scout" as a member of "Merger Acme".';
  const said = async (text: string): Promise<ChatRow | undefined> => {
    let b: Bridge | undefined;
    const s = setup({
      script: (i) => {
        recordWork(i.turnId, workCardOf("tasks.create", {}, { task: { id: "tsk_1", title: "Call Acme" } }));
        b!.addLine(i.turnId, LINE);
        return [{ type: "text", text }, { type: "done" }];
      },
    });
    b = s.bridge;
    await s.say("Go");
    return s.chat.find((r) => r.author.id === LEAD);
  };
  const open = await said("I added Scout.");
  assert.deepEqual((open?.blocks as { type: string; data: { text?: string } }[]).map((x) => x.data.text ?? x.type), ["link_card", LINE]);
  for (const held of [PRIVATELY, NOT_FOR_YOU, NOT_ANY_MORE, ANSWER_HELD]) {
    const post = await said(held);
    assert.equal(post?.body, held);
    assert.deepEqual(post?.blocks, [], held);
  }
});

test("an old chat waits for the first question and is read with it, also when the thread was opened before", async () => {
  for (const openedBefore of [false, true]) {
    const s = setup({ script: reply("Heron.") });
    s.chat.push({ messageId: "msg_old", threadId: T, threadSeq: 1, author: { kind: "person", id: "usr_dana" }, body: "user: The code is heron.", blocks: [], mentions: [], depth: 0 });
    const payload = { messageId: "msg_old", threadId: T, author: { kind: "person", id: "usr_dana" }, mentions: [], depth: 0, copy: true };
    assert.deepEqual(await s.bridge.onEvent(s.ctx, { name: "message.received", payload }), { skipped: "copy" });
    if (openedBefore) s.engine.openThread({ id: T, kind: "chat", starter: "usr_dana", agents: [{ id: LEAD, mode: "lead" }] });
    await s.say("Which code?");
    assert.equal(s.engine.turns(T).length, 1, "one answer, to the question");
    const history = s.provider.sessions[0]?.inputs[0]?.history ?? [];
    assert.equal(history[0]?.id, "msg_old", `opened before: ${openedBefore}`);
  }
});

const authorOf = (h: Harness, id: string): unknown => {
  const r = h.rows("SELECT author_kind, author_id FROM engine_messages WHERE id = ?", id)[0];
  return r && { kind: r["author_kind"], id: r["author_id"] };
};

test("words an agent put into an automation start no answer, and the agent later reads them as the automation's, not the person's", async () => {
  const s = setup({ script: reply("ok") });
  const { id, result } = await s.say("Good morning. The price list has 3 lines.", [], undefined, { filledBy: LEAD });
  assert.deepEqual(result.receivedAs, [], "nobody is woken");
  assert.equal(s.provider.sessions.flatMap((x) => x.inputs).length, 0, "no turn is paid for");
  assert.deepEqual(authorOf(s.h, id), { kind: "agent", id: "svc_automation" });
  const asked = await s.say("How many lines were there?");
  assert.deepEqual(asked.result.receivedAs, [LEAD], "the person's own words still get an answer");
  const seen = s.provider.sessions.flatMap((x) => x.inputs).at(-1)?.history.find((m) => m.body.startsWith("Good morning."));
  assert.deepEqual(seen?.author, { kind: "agent", id: "svc_automation" });
});

test("words an agent put into an automation that name an agent still reach that agent; naming only a person wakes nobody", async () => {
  const s = setup({ script: reply("ok") });
  const toPerson = await s.say("Maya, the list is ready.", [{ kind: "person", id: "usr_maya" }], undefined, { filledBy: LEAD });
  assert.deepEqual(toPerson.result.receivedAs, []);
  const toAgent = await s.say("Please check the list.", [{ kind: "agent", id: LEAD }], undefined, { filledBy: LEAD });
  assert.deepEqual(toAgent.result.receivedAs, [LEAD]);
  assert.deepEqual(authorOf(s.h, toAgent.id), { kind: "agent", id: "svc_automation" }, "the agent it wakes does not take them for the person's");
  assert.deepEqual(s.engine.turns(T).map((x) => x.asker), ["usr_dana"], "the work is still for the person whose automation it is");
});

test("a daily automation that names an agent is answered every day, though the person never writes in between", async () => {
  const s = setup({ script: reply("ok") });
  for (let day = 1; day <= 6; day++) {
    const { result } = await s.say(`Please check the list, day ${day}.`, [{ kind: "agent", id: LEAD }], undefined, { filledBy: LEAD });
    assert.deepEqual(result.receivedAs, [LEAD], `day ${day}`);
  }
  assert.deepEqual([...new Set(s.engine.turns(T).map((x) => x.asker))], ["usr_dana"]);
});

test("an automation's words in a task's chat do not put the agent they name on the person's task; the person's own words do", async () => {
  const on: unknown[] = [];
  const thread = { kind: "thread", scopeType: "task", scopeId: "tsk_1", members: [{ kind: "person", id: "usr_dana" }] };
  const s = setup({ thread, task: { assigned: { kind: "person", id: "usr_dana" }, createdBy: LEAD }, onIt: (i) => on.push(i), script: reply("ok") });
  const job = await s.say("Please do it.", [{ kind: "agent", id: LEAD }], undefined, { filledBy: LEAD });
  assert.deepEqual(job.result.receivedAs, [LEAD], "the agent answers");
  assert.deepEqual(on, []);
  await s.say("Please do it.", [{ kind: "agent", id: LEAD }]);
  assert.deepEqual(on, [{ taskId: "tsk_1", agentId: LEAD }]);
});

test("words a person wrote into their own automation are answered as before", async () => {
  const s = setup({ script: reply("ok") });
  const { id, result } = await s.say("Please check the list.");
  assert.deepEqual(result.receivedAs, [LEAD]);
  assert.deepEqual(authorOf(s.h, id), { kind: "person", id: "usr_dana" });
});

test("an automation's words copied when the thread first opens are the automation's too, and an edit of them reaches the mirror", async () => {
  const s = setup({ script: reply("ok") });
  s.chat.push({ messageId: "msg_old1", threadId: T, threadSeq: 1, author: { kind: "person", id: "usr_dana" }, body: "3 lines", blocks: [], mentions: [], depth: 0, filledBy: LEAD });
  await s.say("now");
  assert.deepEqual(authorOf(s.h, "msg_old1"), { kind: "agent", id: "svc_automation" });
  s.chat.find((r) => r.messageId === "msg_old1")!.body = "4 lines";
  await s.bridge.onEvent(s.ctx, { name: "message.edited", payload: { messageId: "msg_old1", threadId: T } });
  assert.equal(s.h.rows("SELECT body FROM engine_messages WHERE id = ?", "msg_old1")[0]?.["body"], "4 lines");
});

test("a chat opened while the agent works: the person who asked gets the thinking, the steps with what they touched and how long it runs; anyone else gets the plain steps and no thinking", async () => {
  const { coalesceLive } = await import("../live-coalesce.ts");
  let clock = 5_000;
  const line = coalesceLive(() => undefined, { now: () => clock });
  const mid: Record<string, ReturnType<Bridge["liveTurns"]>> = {};
  let b: Bridge | null = null;
  const s = setup({
    now: () => clock,
    soFar: line.soFar,
    stream: (e) => {
      if (e.kind !== "sub") line(e);
      if (e.kind === "step" && e.phase === "input" && b) {
        clock += 3_000;
        for (const who of ["usr_dana", "usr_other"]) mid[who] = b.liveTurns(T, who);
        mid["nobody"] = b.liveTurns(T);
      }
    },
    script: [
      { type: "thinking", text: "Look at the price first." },
      { type: "block", kind: "tool_call", payload: { id: "t1", name: "Read" } },
      { type: "block", kind: "tool_input", payload: { id: "t1", detail: "secret/prices.md" } },
      { type: "block", kind: "tool_result", payload: { id: "t1", ok: true } },
      { type: "text", text: "Done." },
      { type: "done" },
    ],
  });
  b = s.bridge;
  await s.say("go");
  const mine = mid["usr_dana"]![0]!;
  assert.deepEqual(mine.thoughts?.map((x) => x.text), ["Look at the price first."]);
  assert.match(JSON.stringify(mine.steps), /prices\.md/);
  assert.equal(mine.steps?.[0]?.state, "running");
  assert.ok((mine.elapsed ?? 0) >= 3_000);
  for (const who of ["usr_other", "nobody"]) {
    const other = mid[who]![0]!;
    assert.equal(other.thoughts, undefined, who);
    assert.equal(other.steps?.length, 1, who);
    assert.doesNotMatch(JSON.stringify(other.steps), /prices/, who);
  }
});

test("a reply that is private for now shows its words after a reload to the person who asked, and to nobody else", async () => {
  const { noteRead, clearReads } = await import("../../../host/src/seams/answer-reads.ts");
  const mid: string[][] = [];
  let b: Bridge | null = null;
  const s = setup({
    stream: (e) => {
      if (e.kind === "delta" && b) mid.push([undefined, "usr_other", "usr_dana"].map((who) => b!.liveTurns(T, who)[0]!.text));
    },
    script: (i) => {
      noteRead({ thread: i.threadId, agent: i.agent.id, asker: i.asker, resource: { type: "record", id: "rec_1" } });
      return [{ type: "text", text: "The deal is at 310k." }, { type: "done" }];
    },
  });
  b = s.bridge;
  await s.say("where is the deal?");
  clearReads(T, LEAD, "usr_dana");
  assert.deepEqual(mid[0], ["", "", "The deal is at 310k."]);
});

test("a morning check that finds something down names its owner, so they are notified; a quiet one names nobody", async () => {
  const run = async (said: string) => {
    const s = setup({ agents: [{ agentId: WATCHER, mode: "listen", watches: "channel" }], script: reply(said) });
    await s.say("New filing arrived.");
    return s.chat.find((r) => r.author.id === WATCHER)?.mentions ?? [];
  };
  assert.deepEqual(await run("I looked at all five.\n**Needs you:** the mail server is down."), [{ kind: "person", id: "usr_dana" }]);
  assert.deepEqual(await run("All five are up."), []);
  assert.deepEqual(await run('The page says "needs you: log in", which is only its title.'), []);
});

test("only a routine's answer does that: the same words in a normal reply name nobody", async () => {
  const s = setup({ script: reply("Needs you: sign the form.") });
  await s.say("What is left?");
  assert.deepEqual(s.chat.find((r) => r.author.kind === "agent")?.mentions ?? [], []);
});
