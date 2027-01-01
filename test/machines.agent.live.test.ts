// A person asks their agent to manage a computer (ask 100): the agent finds it and sets it, held to that person's own rights.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, call, makeAgent, seededDir } from "./support/live.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { insertSession, sha256 } from "../modules/mcp/projections.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The session the host opens for a CLI engine, for this person, and one tool call through it. */
async function session(d: Daemon, agentId: string, key: string, person: string) {
  const started = await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-start` });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const token = `vys_test_${key}`;
  insertSession(d.db as never, {
    sessionId: `ses_${key}`,
    kind: "driver",
    tokenHash: await sha256(token),
    principal: agentId,
    actingFor: person,
    threadId: started.data.thread.threadId,
    startedAt: Date.now(),
    expiresAt: Date.now() + 3_600_000,
    calls: 0,
  });
  let n = 0;
  const rpc = async (method: string, params: Json): Promise<Json> => {
    const r = await fetch(`${d.url}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
    });
    return (await r.json()) as Json;
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "engine", version: "1" } });
  return async (name: string, args: Json = {}): Promise<Json> => (await rpc("tools/call", { name, arguments: args })).result;
}

const threadOf = (d: Awaited<ReturnType<typeof boot>>, key: string): string => String((d.db!.all("SELECT thread_id FROM mcp_sessions WHERE session_id = ?", "ses_" + key) as Json[])[0]?.thread_id);
/** The turn the session is in: a message a person typed, or, with kind 'wake', a turn nobody's message started. */
function asks(d: Awaited<ReturnType<typeof boot>>, key: string, agentId: string, person: string, kind = "message"): void {
  const thread = threadOf(d, key), message = "msg_" + key;
  d.db!.run("INSERT INTO engine_messages (id, thread_id, thread_seq, author_kind, author_id, mentions, depth, body, at, talk_seq) VALUES (?, ?, 990, 'person', ?, '[]', 0, 'please', ?, 990)", message, thread, person, Date.now());
  d.db!.run("INSERT INTO engine_thread_queue (thread_id, qseq, kind, message_id, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES (?, 990, ?, ?, ?, ?, 0, 'running', ?, 0, 0)", thread, kind, message, agentId, person, Date.now());
}

test("an agent names and stops its person's own computer, and nothing else", { timeout: 150_000 }, async () => {
  const d = await boot(seededDir(), null);
  try {
    const agentId = await makeAgent(d, "Keeper", "You look after the computers.");
    const noah = await join(d, as(d, d.token), "Member", "noah", "Noah");
    // a computer of Olivia's, as a report over its link leaves it
    await call(d, "machines.list", {});
    d.db!.run("INSERT OR REPLACE INTO machines_machine (machine_id, kind, name, owner_id, first_seen) VALUES ('dev_olivia_mac', 'computer', 'Olivia''s Mac', 'usr_olivia', ?)", Date.now());
    const olivia = await session(d, agentId, "keeper-olivia", "usr_olivia");
    // Olivia's own message is what the agent is answering
    asks(d, "keeper-olivia", agentId, "usr_olivia");
    // the two are found by search before they run, as a model does it
    await olivia("tool_search", { query: "machines set" });
    await olivia("tool_search", { query: "machines list" });
    const named = await olivia("machines_set", { machineId: "dev_olivia_mac", nickname: "Office box", drain: true });
    assert.ok(named.isError !== true, JSON.stringify(named));
    assert.match(JSON.stringify(await olivia("machines_list")), /Office box/);
    // the server is an admin's, and an agent carries no admin right
    const server = await olivia("machines_set", { machineId: "space", drain: true });
    assert.equal(server.isError, true, JSON.stringify(server));
    const member = await session(d, agentId, "keeper-noah", noah.id);
    asks(d, "keeper-noah", agentId, noah.id);
    await member("tool_search", { query: "machines set" });
    const refused = await member("machines_set", { machineId: "dev_olivia_mac", nickname: "Mine", drain: false });
    assert.equal(refused.isError, true, JSON.stringify(refused));
    assert.match(JSON.stringify(refused), /not in this Space/, "another person's computer is not shown to them");
    assert.doesNotMatch(JSON.stringify(await olivia("machines_list")), /Mine/);
  } finally {
    await d.stop();
  }
});

test("after a chat read something from outside, or in a routine, an agent change to a computer waits for a person", { timeout: 150_000 }, async () => {
  const d = await boot(seededDir(), null);
  try {
    const agentId = await makeAgent(d, "Keeper", "You look after the computers.");
    await call(d, "machines.list", {});
    d.db!.run("INSERT OR REPLACE INTO machines_machine (machine_id, kind, name, owner_id, first_seen) VALUES ('dev_olivia_mac', 'computer', 'Olivia''s Mac', 'usr_olivia', ?)", Date.now());
    const cases: Array<[string, (thread: string) => void]> = [
      ["outside", (thread) => d.db!.run("INSERT INTO gate_taint (thread_id, source, at) VALUES (?, 'mail.thread.get', ?)", thread, Date.now())],
      ["routine", (thread) => d.db!.run("INSERT INTO engine_thread_queue (thread_id, qseq, kind, agent_id, from_principal, priority, state, enqueued_at, routine, steer) VALUES (?, 999, 'wake', ?, 'usr_olivia', 1, 'running', ?, 1, 0)", thread, agentId, Date.now())],
    ];
    // the turn after a person's answer is a wake: it carries no routine mark and is asked about all the same
    cases.push(["wake", () => asks(d, "wake", agentId, "usr_olivia", "wake")]);
    for (const [key, mark] of cases) {
      const olivia = await session(d, agentId, key, "usr_olivia");
      await olivia("tool_search", { query: "machines set" });
      mark(threadOf(d, key));
      const asked = olivia("machines_set", { machineId: "dev_olivia_mac", nickname: "Taken " + key });
      const answer = await Promise.race([asked, new Promise((r) => setTimeout(() => r("waiting"), 5_000))]);
      const held = d.db!.all("SELECT cap_name, state FROM gate_holds WHERE thread_id = ?", threadOf(d, key)) as Json[];
      assert.equal(held[0]?.cap_name, "machines.set", key + ": " + JSON.stringify(answer));
      assert.doesNotMatch(JSON.stringify((await call(d, "machines.list", {})).data), /Taken/, key);
    }
  } finally {
    await d.stop();
  }
});
