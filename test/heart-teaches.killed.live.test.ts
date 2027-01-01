// A heart on an agent's answer, on a real server that is killed at the worst moment: the lesson is written and the heart does not know it yet. After the restart there is one lesson, the agent's next chat
// hears it, and taking the heart back removes it. Chat, agents, engine, memory and the timed job are live; only the AI company is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { boot, call, connect, HEART_LESSON, hostLog, newAgent, personKey, say, seededDir, signIn, standIn, waitFor } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";

const MINUTE = 60_000;
const HEART = "heart"; // what the button in a chat sends
const read = (dir: string, sql: string): Record<string, unknown>[] => {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  try {
    return db.prepare(sql).all() as Record<string, unknown>[];
  } finally {
    db.close();
  }
};
const marks = (dir: string) => read(dir, "SELECT fact_id FROM memory_fact_links WHERE kind = 'capture' AND ref LIKE 'heart:%'");

test("a heart teaches once, also when the server is killed halfway, and taking it back takes the lesson away", { timeout: 300_000 }, async (t) => {
  const dir = seededDir();
  const { child, d, gone } = await hold(dir);
  let up: Daemon | undefined;
  t.after(async () => {
    child.kill("SIGKILL");
    await up?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const key = personKey();
  await connect(d, key);
  const agentId = (await newAgent(d, "Mira")).id;
  const { threadId } = await say(d, agentId, "Write the October note for Sara.", "ht-1");
  const messages = (await call(d, "chat.messages.list", { threadId })).data.messages as { messageId: string; author: { kind: string }; body: string }[];
  const messageId = messages.find((m) => m.author.kind === "agent" && m.body !== "")!.messageId;

  fs.writeFileSync(path.join(dir, "kill-at"), "heart-kept");
  const given = await call(d, "chat.react", { threadId, messageId, emoji: HEART });
  assert.equal(given.status, 200, JSON.stringify(given.data));
  const late = setTimeout(() => child.kill("SIGTERM"), 60_000);
  const seen = (): string => JSON.stringify([read(dir, "SELECT * FROM memory_hearts"), read(dir, "SELECT * FROM engine_hearts")]);
  assert.equal(await gone, "SIGKILL", `the server was killed at the moment this test is about\n${seen()}\n${hostLog(d)}`);
  clearTimeout(late);
  fs.rmSync(path.join(dir, "kill-at"));
  assert.equal(marks(dir).length, 1, "the lesson was written");
  assert.deepEqual(read(dir, 'SELECT fact_id, "on" FROM memory_hearts').map((r) => ({ ...r })), [{ fact_id: null, on: 1 }]);

  let ahead = 11 * MINUTE; // past the wait before the next try
  const on = (up = await boot(dir, standIn, undefined, { now: () => Date.now() + ahead }));
  await signIn(on, key);
  const lessons = async (): Promise<{ text: string; lesson?: { how?: string } }[]> =>
    (await call(on, "memory.facts.list", { agentId, kind: "lesson", status: ["current", "proposed"] })).data.facts;
  const until = (what: string, ok: () => Promise<boolean> | boolean) =>
    waitFor(
      async () => {
        await on.hooks?.pump?.();
        await on.hooks!.runPeriodic("engine.hearts");
        return (await ok()) ? true : null;
      },
      60_000,
      () => `${what}\n${JSON.stringify([read(dir, "SELECT * FROM engine_hearts"), read(dir, "SELECT * FROM memory_hearts")])}\n${hostLog(on)}`,
    );
  await until("the heart is read again", () => read(dir, "SELECT 1 FROM engine_hearts").length === 0);
  assert.deepEqual((await lessons()).map((l) => [l.text, l.lesson?.how]), [[HEART_LESSON, "heart"]], "one lesson, not two");
  assert.equal(marks(dir).length, 1);
  assert.notEqual(read(dir, "SELECT fact_id FROM memory_hearts")[0]!["fact_id"], null, "the heart knows its lesson now");

  const next = await say(on, agentId, "Write up the November close.", "ht-2");
  assert.ok(next.reply.includes(HEART_LESSON), "the next chat hears it");

  assert.equal((await call(on, "chat.react", { threadId, messageId, emoji: HEART, remove: true })).status, 200);
  await until("the lesson goes with the heart", async () => (await lessons()).length === 0);
  const after = await say(on, agentId, "Write up the December close.", "ht-3");
  assert.ok(!after.reply.includes(HEART_LESSON), "and is not heard again");

  assert.equal((await call(on, "chat.react", { threadId, messageId, emoji: HEART })).status, 200);
  ahead += MINUTE;
  await until("given again it teaches again", async () => (await lessons()).length === 1);
});
