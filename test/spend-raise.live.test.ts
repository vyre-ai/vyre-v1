// What happens to the question a used-up limit asks: it goes to somebody who can answer it, pressing "Raise once" really raises the limit, and two answers that start together do not both take the last one.
import test from "node:test";
import assert from "node:assert/strict";
import { modelled, ok, pumped, req, me } from "./support/model-space.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { Task, Who } from "./support/model-space.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
type Db = { all(sql: string, ...a: unknown[]): unknown[]; run(sql: string, ...a: unknown[]): unknown };
const dbOf = (d: Daemon): Db => (d as unknown as { db: Db }).db;
const start = async (d: Daemon, who: Who, lead: string): Promise<string> => (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [lead] })).thread.threadId;
const write = (d: Daemon, who: Who, lead: string, threadId: string, body: string): Promise<unknown> => ok(d, who.token, "chat.post", { threadId, body, mentions: [{ kind: "agent", id: lead }] });
const ended = (d: Daemon, threadId: string): Promise<{ state: string; error: string | null }> =>
  pumped(d, "the answer to end", async () => {
    const t = (dbOf(d).all("SELECT state, error FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId) as Array<{ state: string; error: string | null }>).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(t.state) ? t : null;
  });
const answer = async (d: Daemon, who: Who, lead: string, body: string): Promise<{ state: string; error: string | null }> => {
  const threadId = await start(d, who, lead);
  await write(d, who, lead, threadId, body);
  return ended(d, threadId);
};
/** Their Vault open and an AI account of their own, so that nothing but the limit can stop their answer. */
const withAccount = async (d: Daemon, who: Who): Promise<void> => {
  const r = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 7).toString("base64") }) });
  assert.equal(r.status, 204);
  await ok(d, who.token, "providers.add", { providerKey: "openai", connection: "api_key", apiKey: "sk-test-fixture-0123456789abcdef", scope: "mine" }); // secret-scan: fake
};
const open = async (d: Daemon, who: Who): Promise<Task[]> =>
  (await ok(d, who.token, "tasks.list", { scope: "all" })).tasks.filter((t) => /limit$/.test(t.title) && !["done", "canceled", "cancelled"].includes(t.state));

test("Raise once raises the limit, and the next time it is used up the question comes again", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead) => {
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "person", scopeId: owner.id, caps: { turnsPerDay: 1 } });
    assert.equal((await answer(d, owner, lead, "One")).state, "completed");
    assert.match(String((await answer(d, owner, lead, "Two")).error), /engine\.spend_limit/);
    const stopped = await start(d, owner, lead);
    await write(d, owner, lead, stopped, "Two again");
    assert.match(String((await ended(d, stopped)).error), /engine\.spend_limit/);
    const cards = await open(d, owner);
    assert.equal(cards.length, 1, "asked once");
    assert.equal(cards[0]!.title, "You hit your daily answers limit");
    await ok(d, owner.token, "tasks.act", { taskId: cards[0]!.id, action: "resolved" });
    await pumped(d, "the raise", async () => (dbOf(d).all("SELECT 1 FROM engine_raises").length === 1 ? true : null));
    const turns = (): Array<{ id: string; state: string }> => dbOf(d).all("SELECT turn_id AS id, state FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", stopped) as Array<{ id: string; state: string }>;
    assert.deepEqual(turns().map((t) => t.state), ["failed"], "nothing starts by itself after a raise");
    await ok(d, owner.token, "engine.turn.retry", { turnId: turns()[0]!.id });
    await pumped(d, "the answer after Try again", async () => (turns().some((t) => t.state === "completed") ? true : null));
    assert.match(String((await answer(d, owner, lead, "Four")).error), /engine\.spend_limit/, "it was raised once, not for good");
    const next = await open(d, owner);
    assert.equal(next.length, 1, "a new question");
    assert.notEqual(next[0]!.id, cards[0]!.id);
  }),
);

test("two answers that start together do not both take the last one", { timeout: 300_000 }, async () =>
  modelled(async (d, owner, lead) => {
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "space", caps: { turnsPerDay: 1 } });
    const [a, b] = [await start(d, owner, lead), await start(d, owner, lead)];
    await Promise.all([write(d, owner, lead, a, "First of two"), write(d, owner, lead, b, "Second of two")]);
    const states = [(await ended(d, a)).state, (await ended(d, b)).state].sort();
    assert.deepEqual(states, ["completed", "failed"]);
  }),
);

test("the limit of a member is asked of the person who manages the Space, and the member can not raise it", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const { token } = await join(d, as(d, owner.token), "Member", "mia", "Mia");
    const mia = await me(d, "member mia", token);
    const own = await pumped(d, "their assistant", async () => (await ok(d, mia.token, "agents.list", { section: "personal", limit: 100 })).agents.find((x) => x.ownerId === mia.id && x.role === "assistant")?.agentId ?? null);
    await withAccount(d, mia);
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "person", scopeId: mia.id, caps: { turnsPerDay: 0 } });
    assert.match(String((await answer(d, mia, own, "Hello")).error), /Someone who can raise it was asked/);
    const cards = await open(d, owner);
    assert.equal(cards.length, 1);
    assert.equal(cards[0]!.title, "Mia hit their daily answers limit");
    assert.deepEqual(cards[0]!.assigned, { kind: "person", id: owner.id });
    await req(d, mia.token, "tasks.act", { taskId: cards[0]!.id, action: "resolved", idempotencyKey: "mia-press" });
    await d.hooks?.pump?.();
    assert.equal(dbOf(d).all("SELECT 1 FROM engine_raises").length, 0, "their press raises nothing");
  }),
);

test("with an admin beside the owner both are asked, once each; when one of them raises the limit it is gone for both", { timeout: 300_000 }, async () =>
  modelled(async (d, owner) => {
    const { token } = await join(d, as(d, owner.token), "Admin", "ann", "Ann");
    const ann = await me(d, "admin ann", token);
    const { token: t2 } = await join(d, as(d, owner.token), "Member", "ben", "Ben");
    const ben = await me(d, "member ben", t2);
    await withAccount(d, ben);
    const own = await pumped(d, "their assistant", async () => (await ok(d, ben.token, "agents.list", { section: "personal", limit: 100 })).agents.find((x) => x.ownerId === ben.id && x.role === "assistant")?.agentId ?? null);
    await ok(d, owner.token, "engine.spend.caps.set", { scope: "person", scopeId: ben.id, caps: { turnsPerDay: 0 } });
    await answer(d, ben, own, "Hello");
    await answer(d, ben, own, "Hello again");
    // what each of them is really shown: their own list, not everybody's
    const mine = async (who: Who): Promise<string[]> => (await ok(d, who.token, "tasks.list", { scope: "mine" })).tasks.filter((t) => /limit$/.test(t.title) && !["done", "canceled", "cancelled"].includes(t.state)).map((t) => t.id);
    const [forOwner, forAnn, forBen] = [await mine(owner), await mine(ann), await mine(ben)];
    assert.equal(forOwner.length, 1, "the owner is asked, once");
    assert.equal(forAnn.length, 1, "the admin is asked too, once");
    assert.deepEqual(forBen, [], "the member has none, they can do nothing with it");
    await ok(d, ann.token, "tasks.act", { taskId: forAnn[0]!, action: "resolved" });
    await pumped(d, "the raise", async () => (dbOf(d).all("SELECT 1 FROM engine_raises").length === 1 ? true : null));
    assert.deepEqual([await mine(owner), await mine(ann)], [[], []], "gone for both");
  }),
);
