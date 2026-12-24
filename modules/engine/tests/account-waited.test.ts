// A message sent before an AI account was connected is answered once one is, for the person who now has one, and only the newest per agent in a chat.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createTurnEngine, scriptedProvider } from "../../../agent/src/turn-engine/index.ts";
import type { ResolvedAccount } from "../../../agent/src/turn-engine/index.ts";
import { answerWhatLackedAI } from "../license-line.ts";

const NOW = 1797498000000;

function turns(list: Array<[string, string, string, string, number, string?]>) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE engine_turns (turn_id TEXT, thread_id TEXT, agent_id TEXT, asker TEXT, state TEXT, error TEXT, started_at INTEGER)");
  for (const [turn, thread, asker, state, at, code] of list)
    db.prepare("INSERT INTO engine_turns VALUES (?, ?, 'agt_a', ?, ?, ?, ?)").run(turn, thread, asker, state, code ? JSON.stringify({ code }) : null, at);
  return { all: (sql: string, ...p: never[]) => db.prepare(sql).all(...p) };
}

test("what lacked an AI account is run again for who has one now, the newest only", async () => {
  const ran: string[] = [];
  const call = async (cap: string, input: unknown, person?: string): Promise<unknown> => {
    if (cap === "engine.accounts.list") return { accounts: person === "usr_dana" ? [{ status: "ok" }] : [{ status: "expired" }] };
    ran.push(`${(input as { turnId: string }).turnId} ${person}`);
    return {};
  };
  const db = turns([
    ["t1", "th1", "usr_dana", "failed", NOW - 5000, "no_account"],
    ["t2", "th1", "usr_dana", "failed", NOW - 4000, "engine.no_account"],
    ["t3", "th2", "usr_sam", "failed", NOW - 3000, "no_account"],
    ["t4", "th3", "usr_dana", "failed", NOW - 2000, "provider.unavailable"],
    ["t5", "th4", "usr_dana", "failed", NOW - 9 * 24 * 3600 * 1000, "no_account"],
  ]);
  assert.deepEqual(await answerWhatLackedAI(call, db, NOW), ["t2"]);
  assert.deepEqual(ran, ["t2 usr_dana"]);
});

test("any number of messages with no AI account never holds the chat: each gets its card, and once connected the next is answered", async () => {
  let account: ResolvedAccount | null = null;
  const p = scriptedProvider({ script: () => [{ type: "text", text: "Hi." }, { type: "done" }] });
  const engine = createTurnEngine({ holder: "host:s", openSession: p.openSession, resolveAccount: async () => account });
  engine.openThread({ id: "T", kind: "chat", starter: "dana", agents: [{ id: "intake", mode: "lead" }] });
  const say = async (body: string): Promise<void> => {
    engine.receive({ threadId: "T", author: { kind: "person", id: "dana" }, body });
    await engine.idle("T");
  };
  for (const body of ["one", "two", "three", "four"]) await say(body);
  assert.deepEqual(engine.turns("T").map((t) => `${t.state} ${t.error?.code}`), Array(4).fill("failed no_account"));
  account = { ref: "#Dana_api", driver: "api", provider: "api", kind: "api_key", payer: "dana", reason: "starter" };
  await say("five");
  assert.equal(engine.turns("T").at(-1)?.state, "completed");
});
