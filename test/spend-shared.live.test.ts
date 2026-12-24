// The two hard moments of a spending limit, on a running Space with a stand-in AI that counts its requests: the money runs out in the middle of an answer, and two people's agents want the last of the Space's money at once.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Task, Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Row = Record<string, unknown>;
const dbOf = (d: Daemon): { all(sql: string, ...a: unknown[]): Row[]; run(sql: string, ...a: unknown[]): unknown } => (d as unknown as { db: never }).db;
interface Turn { id: string; state: string; error: string | null }
const turnsOf = (d: Daemon, threadId: string): Turn[] => dbOf(d).all("SELECT turn_id AS id, state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId) as unknown as Turn[];
const start = async (d: Daemon, who: Who, agent: string): Promise<string> => (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId;
const write = (d: Daemon, who: Who, agent: string, threadId: string, body: string): Promise<unknown> => ok(d, who.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: agent }] });
const ended = (d: Daemon, threadId: string): Promise<Turn> =>
  pumped(d, "the answer to end", async () => {
    const t = turnsOf(d, threadId).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(t.state) ? t : null;
  });
const spent = (d: Daemon): number => Number(dbOf(d).all("SELECT COALESCE(SUM(cost_micros), 0) AS n FROM engine_usage")[0]!["n"]);
const spend = (d: Daemon, person: string, agent: string, micros: number, id: string): unknown =>
  dbOf(d).run("INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros) VALUES (?, NULL, ?, ?, 'seed', ?, 1, 1, ?)", id, agent, person, Date.now(), micros);
const limitCards = async (d: Daemon, who: Who): Promise<Task[]> => (await ok(d, who.token, "tasks.list", { scope: "mine" })).tasks.filter((t) => /limit$/.test(t.title) && !["done", "canceled", "cancelled"].includes(t.state));

test("the money runs out in the middle of a long answer: the next request does not leave, what was done stays, and Try again goes on after a raise", { timeout: 300_000 }, () =>
  modelled(async (d, owner, lead, v) => {
    const LIMIT = 5_000_000;
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "space", caps: { dayMicros: LIMIT } });
    const about = (): number => v.requests.filter((r) => r.includes("Look it up for me")).length;
    v.script.length = 0;
    v.script.push({ text: "I look first.", tool: { name: "threads_list", args: {} } });
    const push = v.requests.push.bind(v.requests);
    // a colleague's agent uses the rest of the day's money while this answer is at its first step
    v.requests.push = (...b: string[]): number => {
      const n = push(...b);
      if (b.some((x) => x.includes("Look it up for me")) && about() === 1) spend(d, "usr_colleague", "agt_colleague", LIMIT, "trn_colleague");
      return n;
    };
    const chat = await start(d, owner, lead);
    await write(d, owner, lead, chat, "Look it up for me");
    const end = await ended(d, chat);
    v.requests.push = push;
    assert.equal(about(), 1, "the request after the tool did not leave");
    assert.equal(end.state, "failed");
    assert.match(String(end.error), /engine\.spend_limit/);
    const kept = JSON.stringify(await ok(d, owner.token, "chat.messages.list", { threadId: chat }));
    assert.ok(kept.includes("I look first."), "what the agent wrote before the stop is still in the chat");
    const cards = await limitCards(d, owner);
    assert.equal(cards.length, 1);
    await ok(d, owner.token, "tasks.act", { taskId: cards[0]!.id, action: "resolved" });
    await pumped(d, "the raise", async () => (dbOf(d).all("SELECT 1 FROM engine_raises").length === 1 ? true : null));
    await ok(d, owner.token, "engine.turn.retry", { turnId: end.id });
    await pumped(d, "the answer after Try again", async () => (turnsOf(d, chat).some((t) => t.state === "completed") ? true : null));
    assert.ok(about() > 1);
  }),
);

/** Mia, a member with an assistant and an AI account of her own, so that nothing but the Space's limit can stop her answer. */
const colleague = async (d: Daemon, owner: Who): Promise<{ who: Who; agent: string }> => {
  const { token } = await join(d, as(d, owner.token), "Member", "mia", "Mia");
  const mia = await me(d, "member mia", token);
  const agent = await pumped(d, "their assistant", async () => (await ok(d, mia.token, "agents.list", { section: "personal", limit: 100 })).agents.find((x) => x.ownerId === mia.id && x.role === "assistant")?.agentId ?? null);
  const u = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${mia.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }) });
  assert.equal(u.status, 204);
  await ok(d, mia.token, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: "sk-test-fixture-0123456789abcdef", scope: "mine" }); // secret-scan: fake
  return { who: mia, agent };
};

// room for the most one request can cost, and not for two
const ROOM_FOR_ONE = 300_000;
for (const [name, field] of [["day", "dayMicros"], ["month", "monthMicros"]] as const)
  test(`two people's agents want the last of the Space's money for the ${name}: the second is told to wait for the first, nobody is asked for more money, and it goes when the first is done`, { timeout: 300_000 }, () =>
    modelled(async (d, owner, lead, v) => {
      const mia = await colleague(d, owner);
      await ok(d, owner.token, "engine.spend.caps.set", { scope: "space", caps: { [field]: ROOM_FOR_ONE } });
      const about = (x: string): number => v.requests.filter((r) => r.includes(x)).length;
      v.script.length = 0;
      v.script.push({ hold: true });
      const first = await start(d, owner, lead);
      await write(d, owner, lead, first, "The first of two");
      await pumped(d, "the first answer to begin", async () => (about("The first of two") > 0 ? true : null));
      const second = await start(d, mia.who, mia.agent);
      await write(d, mia.who, mia.agent, second, "The second of two");
      const end = await ended(d, second);
      assert.equal(about("The second of two"), 0, "its request did not leave");
      assert.match(String(end.error), /engine\.spend_limit/);
      assert.match(String(end.error), /Other work that is running holds the rest/);
      assert.deepEqual(await limitCards(d, owner), [], "the money is there, so nobody is asked to raise the limit");
      await ok(d, owner.token, "engine.stop", { threadId: first });
      await ended(d, first);
      await ok(d, mia.who.token, "engine.turn.retry", { turnId: end.id });
      await pumped(d, "the second answer after Try again", async () => (turnsOf(d, second).some((t) => t.state === "completed") ? true : null));
      assert.ok(spent(d) <= ROOM_FOR_ONE, "the limit was never passed");
    }),
  );
