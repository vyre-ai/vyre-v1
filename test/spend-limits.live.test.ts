// Spending limits on a running Space with a stand-in AI that counts its requests: once a limit of the Space, a person or an agent is used up, the next message sends nothing to the AI company.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped } from "./support/model-space.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Db = { all(sql: string, ...a: unknown[]): unknown[]; run(sql: string, ...a: unknown[]): unknown };
const dbOf = (d: Daemon): Db => (d as unknown as { db: Db }).db;
interface Turn {
  state: string;
  error: string | null;
}
const turnsOf = (d: Daemon, threadId: string): Turn[] =>
  dbOf(d).all("SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId) as Turn[];
const ask = async (d: Daemon, who: Who, lead: string, body: string): Promise<string> => {
  const threadId = (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [lead] })).thread.threadId;
  await ok(d, who.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
  return threadId;
};
const ended = (d: Daemon, threadId: string): Promise<Turn> =>
  pumped(d, "the turn to end", async () => {
    const t = turnsOf(d, threadId).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(t.state) ? t : null;
  });

const SPENT = 5_000_000;
const CASES: Array<{ name: string; scope: "space" | "person" | "agent"; caps: Record<string, number> }> = [
  { name: "the Space's money for the day", scope: "space", caps: { dayMicros: SPENT / 2 } },
  { name: "the Space's money for the month", scope: "space", caps: { monthMicros: SPENT / 2 } },
  { name: "the Space's answers for the day", scope: "space", caps: { turnsPerDay: 1 } },
  { name: "a person's money for the day", scope: "person", caps: { dayMicros: SPENT / 2 } },
  { name: "a person's money for the month", scope: "person", caps: { monthMicros: SPENT / 2 } },
  { name: "a person's answers for the day", scope: "person", caps: { turnsPerDay: 1 } },
  { name: "an agent's answers for the day", scope: "agent", caps: { turnsPerDay: 1 } },
  // one cent is left, and a request may cost more: the money is held before it is asked, not counted after
  { name: "a person's day with less left than the next request may cost", scope: "person", caps: { dayMicros: SPENT + 100_000 } },
];

test("a limit that is used up lets no request out, and says so", { timeout: 400_000 }, async (t) =>
  modelled(async (d, owner, lead, v) => {
    assert.equal((await ended(d, await ask(d, owner, lead, "Say hello"))).state, "completed", "with no limit the AI answers");
    dbOf(d).run(
      "INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros) VALUES ('trn_seed', NULL, ?, ?, 'seed', ?, 100, 40, ?)",
      lead,
      owner.id,
      Date.now(),
      SPENT,
    );
    let i = 0;
    for (const c of CASES)
      await t.test(c.name, async () => {
        const at = { scope: c.scope, ...(c.scope === "person" ? { scopeId: owner.id } : c.scope === "agent" ? { scopeId: lead } : {}) };
        await ok(d, owner.token, "engine.spend.caps.set", { ...at, caps: c.caps });
        try {
          const body = `Question number ${++i} of the limits`;
          const end = await ended(d, await ask(d, owner, lead, body));
          assert.equal(v.requests.filter((r) => r.includes(body)).length, 0, "no request about it left the Space");
          assert.equal(end.state, "failed");
          assert.match(String(end.error), /engine\.spend_limit/);
        } finally {
          await ok(d, owner.token, "engine.spend.caps.set", { ...at, caps: {} });
        }
        const again = `Question number ${i} once more`;
        assert.equal((await ended(d, await ask(d, owner, lead, again))).state, "completed", "with the limit gone the AI answers");
      });
  }),
);
