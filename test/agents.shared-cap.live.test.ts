// A maker's money limit is for the maker and every helper under it, together (lead, 23 Dec 2026). On a running Vyre, paid by the Space's AI key, so each answer costs real money in the meters.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, lastAgentReply, makeAgent, ok, scriptedModel, seededDir, startChat, waitFor } from "./support/eco-live.ts";
import { insertSession, sha256 } from "../modules/mcp/projections.ts";
import { SPACE_KEY, vendor } from "./member-key-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What the next answer costs, in dollars, and how many times a model was asked. */
let price = 0;
// only the chats this test writes in are counted and cost money: a helper also works by itself in the background
const written = new Set<string>();
const askedIn = new Set<string>();
const model = scriptedModel(async function* (input) {
  askedIn.add(input.threadId);
  yield { type: "usage", inputTokens: 100, outputTokens: 100, costUsd: written.has(input.threadId) ? price : 0 } as never;
  yield { type: "text", text: "Done." } as never;
});

async function session(d: Daemon, agentId: string, key: string) {
  const threadId = await startChat(d, agentId, key);
  await ok(d, "threads.set_mode", { threadId, mode: "never" });
  const token = `vys_test_${key}`;
  insertSession(d.db as never, { sessionId: `ses_${key}`, kind: "driver", tokenHash: await sha256(token), principal: agentId, actingFor: "usr_olivia", threadId, startedAt: Date.now(), expiresAt: Date.now() + 3_600_000, calls: 0 });
  let n = 0;
  const rpc = async (method: string, params: J): Promise<J> =>
    (await fetch(`${d.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) })).json();
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "engine", version: "1" } });
  const tool = async (name: string, args: J): Promise<J> => {
    const r = await rpc("tools/call", { name, arguments: args });
    return r.result ?? r;
  };
  return { threadId, tool };
}

/** The agent makes a helper for a job, as it would in a chat. */
async function makeHelper(d: Daemon, makerId: string, key: string): Promise<string> {
  const { threadId, tool } = await session(d, makerId, `${key}-maker`);
  const have = new Set((d.db.all("SELECT id FROM agents_agent") as J[]).map((x) => String(x.id)));
  const args = { threadId, title: `Job ${key}`, brief: "List the companies in records.", idempotencyKey: `${key}-job` };
  let r = await tool("crew_start", args);
  if (/not_loaded/.test(JSON.stringify(r))) {
    await tool("tool_search", { query: "crew_start" });
    r = await tool("crew_start", args);
  }
  assert.ok(!(r.isError === true || r.error !== undefined), JSON.stringify(r));
  const id = (d.db.all("SELECT id FROM agents_agent") as J[]).map((x) => String(x.id)).find((x) => !have.has(x));
  assert.ok(id, "a helper was made");
  return id;
}

/** A person writes to the agent; answers what came back and whether a model was asked. */
async function writeTo(d: Daemon, agentId: string, key: string): Promise<{ reply: string; asked: boolean }> {
  const threadId = await startChat(d, agentId, key);
  written.add(threadId);
  await ok(d, "chat.post", { threadId, body: "Please go on.", idempotencyKey: `${key}-post` });
  // an answer is words; a refusal is a failed turn that carries the reason
  const reply = await waitFor(async () => (await lastAgentReply(d, threadId)) ?? (await refusal(d, threadId)), 30_000);
  return { reply, asked: askedIn.has(threadId) };
}

async function refusal(d: Daemon, threadId: string): Promise<string | null> {
  const ms = (await call(d, "chat.messages.list", { threadId })).data.messages as J[] | undefined;
  const b = (ms ?? []).flatMap((m) => m.blocks ?? []).find((x: J) => x.type === "turn_status" && x.data?.code === "engine.spend_limit");
  return (b?.data?.detail as string | undefined) ?? null;
}

const limitCards = async (d: Daemon): Promise<J[]> => ((await ok(d, "tasks.list", { scope: "all" })).tasks as J[]).filter((t) => /limit/.test(String(t.title)));

test("a maker and its helpers share the maker's daily limit, and the owner is asked once", { timeout: 300_000 }, async () => {
  const stub = await vendor();
  const d = await boot(seededDir(), model);
  try {
    const unlock = await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }) });
    assert.equal(unlock.status, 204);
    const ep = await ok(d, "providers.custom_add", { name: "Stub Go", baseUrl: stub.base, apiKey: SPACE_KEY, scope: "mine", idempotencyKey: "ep" });
    await ok(d, "providers.space_key.set", { providerKey: ep.endpoint.key, apiKey: SPACE_KEY, idempotencyKey: "sk" });
    await ok(d, "engine.pool.status", {});

    const maker = await makeAgent(d, "Finder");
    await ok(d, "agents.update", { agentId: maker, patch: { limits: { dayCostMicros: 5_000_000 } }, idempotencyKey: "cap" });
    const first = await makeHelper(d, maker, "first");
    const second = await makeHelper(d, maker, "second");
    const grandchild = await makeHelper(d, first, "third");

    price = 3;
    assert.equal((await writeTo(d, first, "w1")).asked, true, "3 of 5 dollars used");
    assert.equal((await writeTo(d, grandchild, "w2")).asked, true, "a helper of a helper, 6 used when it ends");

    for (const [who, key] of [[second, "w3"], [maker, "w4"], [first, "w5"]] as const) {
      const r = await writeTo(d, who, key);
      assert.equal(r.asked, false, `${key}: no model is asked once the shared limit is used`);
      assert.match(r.reply, /Finder has used its daily limit/, key);
    }
    const cards = await limitCards(d);
    assert.equal(cards.length, 1, JSON.stringify(cards.map((c) => c.title)));
    assert.match(String(cards[0].title), /^Finder hit its daily limit/);

    // only the server asks these: a person is refused, or finds no such call
    assert.ok([403, 404].includes((await call(d, "agents.line", { agentId: first })).status));
    assert.ok([403, 404].includes((await call(d, "engine.spend.agent_gate", { agentId: maker, threadId: "thr_x", asker: "usr_olivia" })).status));

    // what a helper spent still counts after it is thrown away
    await ok(d, "agents.delete", { agentId: grandchild, idempotencyKey: "bin" });
    assert.equal((await writeTo(d, maker, "w7")).asked, false, "throwing a helper away gives no money back");

    // the owner raises it once, and the family answers again
    const block = (await ok(d, "tasks.get", { taskId: cards[0].id ?? cards[0].taskId })).task.blocks[0];
    await ok(d, block.data.raiseOnce.cap, { ...block.data.raiseOnce.input, idempotencyKey: "raise" });
    assert.equal((await writeTo(d, second, "w8")).asked, true, "raised once by the card");

    // somebody else's agent is not stopped by it
    const other = await makeAgent(d, "Elsewhere");
    assert.equal((await writeTo(d, other, "w6")).asked, true);
  } finally {
    await d.stop();
    await stub.close();
  }
});
