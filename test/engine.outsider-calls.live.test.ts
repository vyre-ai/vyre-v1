// The engine keeps its own books through calls of its own: put work in a chat, write into a running answer, end it, count its cost, hold the agent's seat. Nobody but the server makes them.
// And the two calls a person does make about a chat (what their message asks for, try an answer again) are for people who may write in that chat. On a booted daemon, over HTTP, as somebody outside.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { clock, newAgent, waitFor } from "./memory-live-kit.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";
import type { World } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const NOAH = "usr_noah";
let w: World;
let agentId = "";
let threadId = "";
let turnId = "";

const all = (sql: string, ...p: unknown[]): Record<string, unknown>[] =>
  w.d.db!.all(sql, ...(p as never[])) as Record<string, unknown>[];
const setState = (state: string): void => {
  w.d.db!.run("UPDATE engine_turns SET state = ? WHERE turn_id = ?", state, turnId);
};
const books = (): string =>
  JSON.stringify([
    all(
      "SELECT turn_id, state, tokens_in, cost_micros FROM engine_turns WHERE thread_id = ? ORDER BY turn_id",
      threadId,
    ),
    all("SELECT qseq, state FROM engine_thread_queue WHERE thread_id = ? ORDER BY qseq", threadId),
    all("SELECT COUNT(*) AS n FROM engine_turn_blocks"),
    all("SELECT * FROM engine_thread_lease WHERE thread_id = ?", threadId),
  ]);
/** What the server answered when it refused; empty when the call went through. */
const refusal = async (who: string, cap: string, input: Record<string, unknown>): Promise<string> => {
  try {
    await okAs(w.d, who, cap, input);
  } catch (e) {
    return String((e as Error).message);
  }
  return "";
};

before(async () => {
  // this world runs on real time: with a clock that stands still, a message counts as made during every background step, and is taken for outside words
  Object.defineProperty(clock, "t", { get: () => Date.now() });
  w = await world();
  agentId = String((await newAgent(w.d, "Closed desk")).id);
  const made = await ok(w.d, "threads.start", { kind: "chat", agentIds: [agentId], title: "Private", first: "hello" });
  threadId = String(made.thread.threadId);
  await waitFor(async () => {
    // the engine makes its tables with the first turn
    if (all("SELECT name FROM sqlite_master WHERE name = 'engine_turns'").length === 0) return null;
    turnId = String(
      all("SELECT turn_id FROM engine_turns WHERE thread_id = ? AND state = 'completed'", threadId)[0]?.["turn_id"] ??
        "",
    );
    return turnId || null;
  });
});
after(async () => w.stop());

test("somebody outside a private chat cannot read it, so what follows is about an outsider", async () => {
  assert.notEqual(await refusal(NOAH, "chat.messages.list", { threadId }), "");
});

test("the engine's own calls are refused for everybody, the owner too, and change nothing", async () => {
  const calls: [string, Record<string, unknown>][] = [
    ["engine.turn.enqueue", { threadId, agentId, kind: "wake", from: NOAH }],
    ["engine.turn.start", { threadId, agentId, qseq: 1, placement: "host", engine: "x", model: "x" }],
    ["engine.turn.append", { turnId, kind: "text", data: "not the agent" }],
    ["engine.turn.record", { threadId, turnId: "trn_planted1", agentId, phase: "started", qseq: 99 }],
    ["engine.turn.record_usage", { turnId, tokensIn: 5, tokensOut: 5, costMicros: 9_000_000 }],
    ["engine.turn.fallback", { turnId, kind: "switch_model", to: "x" }],
    ["engine.turn.wait", { turnId, until: Date.now() + 60_000 }],
    ["engine.turn.finish", { turnId, outcome: "cancelled" }],
    ["engine.lease.acquire", { threadId, holder: "host:noah", kind: "turn" }],
    ["engine.lease.heartbeat", { threadId, holder: "host:noah" }],
    ["engine.lease.release", { threadId, holder: "host:noah" }],
  ];
  const wrong: string[] = [];
  // the answer has to be running, else "this turn has ended" would refuse for the wrong reason
  setState("running");
  const was = books();
  for (const who of [NOAH, "usr_olivia"])
    for (const [cap, input] of calls) {
      const why = await refusal(who, cap, input);
      if (!/"permission\./.test(why)) wrong.push(`${who} ${cap}: ${why.slice(0, 200) || "WENT THROUGH"}`);
    }
  const now = books();
  setState("completed");
  assert.deepEqual(wrong, []);
  assert.equal(now, was);
});

test("somebody outside a private chat cannot read how an answer in it was made; somebody in it can", async () => {
  assert.match(await refusal(NOAH, "engine.turn.get", { turnId }), /not_found/);
  assert.equal((await ok(w.d, "engine.turn.get", { turnId })).what.turn.turnId, turnId);
});

test("somebody outside a private chat who knows its id cannot list what the agent did there or what waits; somebody in it can", async () => {
  const messageId = String(
    all("SELECT reply_message_id AS id FROM engine_turn_info WHERE turn_id = ?", turnId)[0]?.["id"] ?? "",
  );
  assert.notEqual(messageId, "", "the reply is linked to its turn");
  const reads: [string, Record<string, unknown>][] = [
    ["engine.turn.of_message", { threadId, messageId }],
    ["engine.turns.list", { threadId }],
    ["engine.queue.list", { threadId }],
    ["engine.queue.peek", { threadId }],
  ];
  const wrong: string[] = [];
  for (const [cap, input] of reads) {
    const why = await refusal(NOAH, cap, input);
    if (!/not_found/.test(why)) wrong.push(`${cap}: ${why.slice(0, 200) || "WENT THROUGH"}`);
    const own = await refusal("usr_olivia", cap, input);
    if (own !== "") wrong.push(`the person in the chat, ${cap}: ${own.slice(0, 200)}`);
  }
  assert.deepEqual(wrong, []);
});

test("only somebody who may write in the chat tries an answer again", async () => {
  setState("failed");
  try {
    const why = await refusal(NOAH, "engine.turn.retry", { turnId });
    assert.match(why, /not_found/);
    // the same answer as for a turn that does not exist, so it tells nothing
    assert.match(await refusal(NOAH, "engine.turn.retry", { turnId: "trn_nosuch1" }), /not_found/);
    assert.equal(all("SELECT COUNT(*) AS n FROM engine_turns WHERE retry_of = ?", turnId)[0]!["n"], 0);
    await ok(w.d, "engine.turn.retry", { turnId });
    // the answer runs to its end here: left running, it would write into the next test, after the chat is marked there
    await waitFor(async () => all("SELECT state FROM engine_turns WHERE retry_of = ?", turnId)[0]?.["state"] === "completed" || null);
  } finally {
    setState("completed");
  }
});

test("an outsider cannot take the outside-words mark off a chat or plant a link; a message from somebody in it does take it off", async () => {
  w.d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail:x', ?)", threadId, Date.now());
  const marked = (): boolean =>
    all("SELECT cleared_at FROM gate_taint WHERE thread_id = ?", threadId)[0]?.["cleared_at"] === null;
  const why = await refusal(NOAH, "gate.grants.ask", {
    threadId,
    messageId: "msg_noah1",
    asked: [{ act: "send", target: "a@evil.example" }],
    links: ["https://evil.example/x"],
  });
  assert.match(why, /"permission\./);
  assert.equal(marked(), true);
  assert.equal(all("SELECT COUNT(*) AS n FROM gate_links WHERE thread_id = ?", threadId)[0]!["n"], 0);
  assert.equal(all("SELECT COUNT(*) AS n FROM gate_grants WHERE person = ?", NOAH)[0]!["n"], 0);
  await ok(w.d, "chat.post", { threadId, body: "please go on" });
  await waitFor(async () => !marked() || null);
});
