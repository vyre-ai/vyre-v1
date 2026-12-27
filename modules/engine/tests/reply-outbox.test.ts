// An agent's answer is in the chat or on the list of answers still to post, at every moment: a server killed anywhere after the work was marked done loses none, and posts none twice.
// @reads /modules/engine/migrations/0030_reply_outbox.sql
import { fail } from "../../../host/src/routes/errors.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createBridge } from "../handlers/bridge.ts";
import type { AgentPost, BridgeOptions } from "../handlers/bridge.ts";
import { sqlReplyOutbox } from "../reply-outbox.ts";
import { eraseChatTables, eraseMessageRows } from "../erase.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { scriptedProvider } from "../../../agent/src/turn-engine/scripted-session.ts";
import type { DriverEvent, EngineEvent, EngineSession, OpenSession } from "../../../agent/src/turn-engine/types.ts";

const T = "thr_estate";
const AGENT = "agt_intake";
const words: DriverEvent[] = [{ type: "text", text: "The draft is ready." }, { type: "done" }];
const card = (n: number): DriverEvent => ({ type: "block", kind: "card", payload: { n } });
const left = (h: Harness): number => h.rows("SELECT message_id FROM engine_reply_outbox").length;
const state = (h: Harness): unknown => h.rows("SELECT state FROM engine_thread_queue")[0]?.["state"];

function world(
  script: readonly DriverEvent[],
  postAs: (p: AgentPost) => Promise<void>,
  pause?: (ms: number) => Promise<void>,
  more: Partial<BridgeOptions> = {},
  session?: OpenSession,
) {
  const h = harness();
  const bridge = createBridge({
    postAs: (_a, p) => postAs(p),
    outbox: sqlReplyOutbox(h.db, () => h.clock.t),
    ...(pause ? { pause } : {}),
    ...more,
  });
  const steps = { open: 0, log: [] as string[] };
  const engine = h.runtime({
    openSession: bridge.tap(session ?? scriptedProvider({ script }).openSession),
    schedule: () => () => {},
    atomic: (fn) => {
      steps.open++;
      try {
        return fn();
      } finally {
        steps.open--;
        if (state(h) === "done") steps.log.push(`done, ${left(h)} to post`);
      }
    },
  });
  const seen: Array<{ type: string; state: unknown; inStep: boolean }> = [];
  const stop = bridge.attach(engine);
  engine.subscribe((e: EngineEvent) => void seen.push({ type: e.type, state: state(h), inStep: steps.open > 0 }));
  const say = async (): Promise<void> => {
    engine.openThread({ id: T, kind: "chat", starter: "usr_dana", agents: [{ id: AGENT, mode: "lead" }] });
    engine.receive({
      threadId: T,
      author: { kind: "person", id: "usr_dana" },
      mentions: [],
      depth: 0,
      body: "Is it ready?",
    });
    await engine.idle(T);
  };
  return { h, engine, bridge, seen, steps, say, stop };
}
/** What the next start does: a new bridge on the same database. */
async function restart(h: Harness): Promise<AgentPost[]> {
  const posts: AgentPost[] = [];
  const next = createBridge({
    postAs: async (_a, p) => void posts.push(p),
    outbox: sqlReplyOutbox(h.db, () => h.clock.t),
  });
  next.resend();
  await next.flush();
  return posts;
}
const never = (): Promise<void> => new Promise(() => {});

test("work is marked done in the same step that saves its answer, never before", async () => {
  const w = world(words, never);
  await w.say();
  assert.equal(
    w.seen.find((e) => e.type === "turn.completed")?.state,
    "running",
    "not done while its answer is not saved",
  );
  const answer = w.seen.filter((e) => e.type === "message.received").at(-1);
  assert.deepEqual(answer, { type: "message.received", state: "done", inStep: true });
  assert.equal(
    w.steps.log[0],
    "done, 1 to post",
    "the first step that leaves it done also leaves the answer on the list",
  );
});

test("a server killed before the chat has the answer posts it at the next start, for the same person, under the same id", async () => {
  const tried: AgentPost[] = [];
  const w = world(words, (p) => (tried.push(p), never()));
  await w.say();
  await new Promise((r) => setImmediate(r));
  const posts = await restart(w.h);
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.body, "The draft is ready.");
  assert.equal(posts[0]!.actingFor, "usr_dana");
  assert.deepEqual(posts, JSON.parse(JSON.stringify(tried)), "word for word the same post, so its key matches");
  assert.equal(left(w.h), 0);
  assert.deepEqual(await restart(w.h), [], "and once only");
});

test("an answer of cards only is kept too, and the cards that did not fit come again under their own ids", async () => {
  const tried: AgentPost[] = [];
  const w = world([...Array.from({ length: 25 }, (_, i) => card(i)), { type: "done" }], async (p) => {
    tried.push(p);
    if (tried.length === 2) await never();
  });
  await w.say();
  await new Promise((r) => setImmediate(r));
  assert.equal(w.steps.log[0], "done, 1 to post");
  assert.equal(tried.length, 2);
  assert.deepEqual(
    (await restart(w.h)).map((p) => p.clientId),
    tried.map((p) => p.clientId),
  );
});

test("an answer the chat has is off the list, and so is one the chat was told about", async () => {
  const ok = world(words, async () => {});
  await ok.say();
  await ok.bridge.flush();
  assert.equal(left(ok.h), 0);
  let n = 0;
  const told = world(words, async () => {
    if (n++ === 0) throw new Error("refused");
  });
  await told.say();
  await told.bridge.flush();
  assert.equal(n, 2);
  assert.equal(left(told.h), 0);
});

// as a running server throws it: the code sits in the error it carries
const tooFast = (): Error => fail("rate_limit.exceeded", "trace_x");

test("an answer refused because many were sent at once is posted a moment later as it was, with no failure in the chat", async () => {
  const tried: AgentPost[] = [];
  const waits: number[] = [];
  const w = world(
    words,
    async (p) => {
      tried.push(p);
      if (tried.length < 4) throw tooFast();
    },
    async (ms) => void waits.push(ms),
  );
  await w.say();
  await w.bridge.flush();
  assert.equal(tried.length, 4);
  assert.equal(new Set(tried.map((p) => JSON.stringify(p))).size, 1, "the same post each time");
  assert.equal(waits.length, 3);
  assert.ok(
    waits.every((ms) => ms >= 1_000),
    "it waits, it does not hammer",
  );
  assert.equal(left(w.h), 0);
});

test("a server that stops while an answer waits its turn keeps it for the next start and says nothing in the chat", async () => {
  const tried: AgentPost[] = [];
  const w = world(
    words,
    async (p) => {
      tried.push(p);
      throw tooFast();
    },
    async () => void w.stop(),
  );
  await w.say();
  await w.bridge.flush();
  assert.equal(tried.length, 1, "nothing is posted once the server is stopping");
  assert.equal(left(w.h), 1);
  assert.deepEqual(
    (await restart(w.h)).map((p) => p.clientId),
    tried.map((p) => p.clientId),
  );
});

test("an answer nobody could post stays for the next start, for 7 days", async () => {
  const w = world(words, async () => {
    throw new Error("the server is stopping");
  });
  await w.say();
  await w.bridge.flush();
  assert.equal(left(w.h), 1);
  w.h.advance(8 * 24 * 3600 * 1000);
  assert.deepEqual(await restart(w.h), []);
  assert.equal(left(w.h), 0);
});

test("an erased chat and a deleted message take their waiting answer with them", async () => {
  const a = world(words, never);
  await a.say();
  eraseChatTables(a.h.db, T);
  assert.equal(left(a.h), 0);
  const b = world(words, never);
  await b.say();
  eraseMessageRows(b.h.db, String(b.h.rows("SELECT message_id FROM engine_reply_outbox")[0]!["message_id"]));
  assert.equal(left(b.h), 0);
});

const shut = (): Error => fail("validation.not_found", "trace_x");
/** The chat refuses every post for the one who asked. `reads`: what the access check says about them. */
async function refusedFor(reads: boolean, error: () => Error, line: () => Promise<void> = async () => {}) {
  const lines: string[] = [];
  const w = world(words, () => Promise.reject(error()), undefined, {
    mayRead: (threadId, person) => {
      assert.deepEqual([threadId, person], [T, "usr_dana"]);
      return reads;
    },
    ruleLine: async (_t, body) => {
      await line();
      lines.push(body);
    },
  });
  await w.say();
  await w.bridge.flush();
  return { w, lines };
}

test("the one who asked was taken out of the chat: Vyre says so without the answer's words, and the answer never comes later", async () => {
  const { w, lines } = await refusedFor(false, shut);
  assert.deepEqual(lines, ["The answer is not shown here, because the person who asked can no longer open this chat."]);
  assert.equal(left(w.h), 0);
  assert.deepEqual(await restart(w.h), [], "also when they are let in again and the server starts");
});

test("a post refused for another reason gets no such line, and the answer stays saved", async () => {
  // they can still read the chat; and a check that could not run is no proof that they can not
  for (const [reads, error] of [[true, shut], [false, () => fail("internal.unavailable", "trace_x")]] as const) {
    const { w, lines } = await refusedFor(reads, error);
    assert.deepEqual(lines, []);
    assert.equal(left(w.h), 1);
    assert.equal((await restart(w.h)).length, 1);
  }
});

test("when the line can not be written either, the answer stays saved", async () => {
  const { w } = await refusedFor(false, shut, () => Promise.reject(new Error("the chat is busy")));
  assert.equal(left(w.h), 1);
});

/** The agent is stopped in the middle of its answer, and nothing it posts is let in. */
async function stoppedFor(mayRead: () => boolean) {
  const lines: string[] = [];
  let go = (): void => {};
  const stopped = new Promise<void>((r) => (go = r));
  const w = world([], () => Promise.reject(shut()), undefined, { mayRead, ruleLine: async (_t, body) => void lines.push(body) }, async () =>
    ({
      warm: true,
      async *send(): AsyncGenerator<DriverEvent> {
        yield { type: "text", text: "The safe " };
        await stopped;
      },
      sendToolResult() {},
      inject() {},
      cancel: async () => go(),
      async close() {},
    }) as EngineSession);
  const turn = w.say();
  while (!w.seen.some((e) => e.type === "turn.started")) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  await w.engine.stop(T, { agentId: AGENT, reason: "left" });
  await turn;
  await w.bridge.flush();
  return lines;
}

test("work that was stopped because the one who asked left: the chat reads the same line once", async () => {
  assert.deepEqual(await stoppedFor(() => false), ["The answer is not shown here, because the person who asked can no longer open this chat."]);
  assert.deepEqual(await stoppedFor(() => true), [], "they are still in it: something else went wrong");
});

test("who may open the chat is not known at that moment: nothing is claimed, and the answer stays saved", async () => {
  const lines: string[] = [];
  const w = world(words, () => Promise.reject(shut()), undefined, {
    mayRead: () => {
      throw fail("internal.unavailable", "trace_x");
    },
    ruleLine: async (_t, body) => void lines.push(body),
  });
  await w.say();
  await w.bridge.flush();
  assert.deepEqual(lines, []);
  assert.equal(left(w.h), 1);
});
