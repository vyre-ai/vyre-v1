// People, agents and used money for the tests about a limit on an agent: who is asked, what a press raises, and what became of an answer.
import assert from "node:assert/strict";
import { modelled, ok, pumped, me } from "./model-space.ts";
import { as, join } from "./people.ts";
import type { Caller } from "./people.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import type { Task, Who } from "./model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
export type Db = { all(sql: string, ...a: unknown[]): unknown[]; run(sql: string, ...a: unknown[]): unknown };
export type Person = Who & { call: Caller };
export const dbOf = (d: Daemon): Db => (d as unknown as { db: Db }).db;
export const DOLLAR = 1_000_000;

export const person = async (d: Daemon, owner: Who, role: "Admin" | "Member", user: string, name: string): Promise<Person> => {
  const { token } = await join(d, as(d, owner.token), role, user, name);
  const who = await me(d, user, token);
  const r = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }) });
  assert.equal(r.status, 204);
  await ok(d, token, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: "sk-test-fixture-0123456789abcdef", scope: "mine" }); // secret-scan: fake
  return { ...who, call: as(d, token) };
};
/** An agent of theirs that these people can see, so a limit can be set on it. */
export const agentOf = async (d: Daemon, who: Person, seenBy: readonly Who[]): Promise<string> => {
  const id = (await ok(d, who.token, "agents.create", { name: "Finder", role: "Helps." })).agent.agentId;
  for (const p of seenBy) await ok(d, who.token, "access.share", { resource: { type: "agent", id }, subject: { kind: "person", id: p.id }, level: "view" });
  return id;
};
let seq = 0;
export const spent = (d: Daemon, agentId: string, who: Who, dollars: number): void =>
  void dbOf(d).run("INSERT INTO engine_usage (turn_id, thread_id, agent_id, person_id, model, at, tokens_in, tokens_out, cost_micros) VALUES (?, NULL, ?, ?, 'seed', ?, 1, 1, ?)", `trn_seed${++seq}`, agentId, who.id, Date.now(), dollars * DOLLAR);
/** They write to the agent in a new chat: what became of the answer. */
export const ask = async (d: Daemon, who: Who, agentId: string): Promise<string> => {
  const threadId = (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
  await ok(d, who.token, "chat.post", { threadId, body: "Hello", mentions: [{ kind: "agent", id: agentId }] });
  return pumped(d, "the answer to end", async () => {
    const t = (dbOf(d).all("SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId) as Array<{ state: string; error: string | null }>).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(t.state) ? `${t.state} ${t.error ?? ""}` : null;
  });
};
export const questions = async (d: Daemon, who: Who): Promise<Task[]> =>
  (await ok(d, who.token, "tasks.list", { scope: "mine" })).tasks.filter((t) => /limit$/.test(t.title) && !["done", "canceled", "cancelled"].includes(t.state));
export const raises = (d: Daemon): number => dbOf(d).all("SELECT 1 FROM engine_raises").length;
export const press = async (d: Daemon, who: Who, taskId: string): Promise<void> => {
  await ok(d, who.token, "tasks.act", { taskId, action: "resolved" });
  // the press reaches the limits as an event: let everything that waits be delivered
  for (let i = 0; i < 20; i++) await d.hooks?.pump?.();
};
export const REFUSED = /engine\.spend_limit/;
