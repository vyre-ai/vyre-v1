// "Pause all AI" on a running Space with a stand-in AI that counts its requests: the pause holds a chat before its first request and in the middle of its work, and lifting it lets both go on.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped } from "./support/model-space.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const turnsOf = (d: Daemon, threadId: string): Array<{ state: string; error: string | null }> =>
  (d as unknown as { db: { all(sql: string, ...a: unknown[]): unknown[] } }).db.all(
    "SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq",
    threadId,
  ) as Array<{ state: string; error: string | null }>;
const ask = async (d: Daemon, who: Who, lead: string, body: string): Promise<string> => {
  const threadId = (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [lead] })).thread.threadId;
  await ok(d, who.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
  return threadId;
};
const pausedTurn = (d: Daemon, threadId: string): Promise<true> =>
  pumped(d, "the work waits for the pause", async () => (turnsOf(d, threadId).some((t) => t.state === "failed" && String(t.error).includes("engine.ai_paused")) ? true : null));
const answered = (d: Daemon, threadId: string): Promise<true> =>
  pumped(d, "the answer", async () => (turnsOf(d, threadId).at(-1)?.state === "completed" ? true : null));

test("while AI is paused a message sends nothing to the AI company, and it is answered after the pause", { timeout: 240_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    const asked = (): number => v.requests.filter((r) => JSON.stringify(r).includes("Are you there?")).length;
    await answered(d, await ask(d, owner, lead, "Say hello"));
    assert.ok(v.requests.length > 0, "without a pause the AI is asked");
    await ok(d, owner.token, "engine.spend.pause_all", { reason: "Costs" });
    const chat = await ask(d, owner, lead, "Are you there?");
    await pausedTurn(d, chat);
    assert.equal(asked(), 0, "no request about it left the Space");
    await ok(d, owner.token, "engine.spend.resume_all");
    await answered(d, chat);
    assert.ok(asked() > 0);
  }),
);

test("a pause in the middle of an agent's work stops it before its next request, and it goes on after the pause", { timeout: 240_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    await answered(d, await ask(d, owner, lead, "Say hello"));
    const about = (): number => v.requests.filter((r) => r.includes("Look it up for me")).length;
    v.script.length = 0;
    // the stand-in AI asks for a tool; the pause is pressed the moment that request has arrived, so the next one is the one that must not leave
    v.script.push({ tool: { name: "threads_list", args: {} } });
    const push = v.requests.push.bind(v.requests);
    const db = (d as unknown as { db: { run(sql: string, ...a: unknown[]): unknown } }).db;
    v.requests.push = (...b: string[]): number => {
      const n = push(...b);
      if (b.some((x) => x.includes("Look it up for me")) && about() === 1) db.run("INSERT OR REPLACE INTO engine_spend_state (id, paused, paused_by, reason, at) VALUES ('space', 1, ?, 'Costs', ?)", owner.id, Date.now());
      return n;
    };
    const chat = await ask(d, owner, lead, "Look it up for me");
    await pausedTurn(d, chat);
    assert.equal(about(), 1, "the request after the tool did not leave");
    v.requests.push = push;
    await ok(d, owner.token, "engine.spend.resume_all");
    await answered(d, chat);
    assert.ok(about() > 1);
  }),
);
