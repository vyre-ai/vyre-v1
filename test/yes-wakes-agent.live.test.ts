// An agent asks its person for something only that person may do, and the answer comes later: after another agent answered in the same chat, after a restart, hours on. The agent goes on, for that
// person. The card runs as the person, so nobody is written down as "acting for" on it; the answer names them all the same (modules/gate approve.ts payloadOf). On a booted server.
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { boot, clock, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { ok, okAs, PEOPLE } from "./vault-turn-asker-kit.ts";
import { insertSession, sha256 } from "../modules/mcp/projections.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import type { DriverEvent, EngineSession, OpenSession } from "../agent/src/turn-engine/types.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Turn = { asker: string; state: string; error: string | null };

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

/** What the model is told each turn; it answers in one line. */
const heard: string[] = [];
const open: OpenSession = async () =>
  ({
    warm: true,
    async *send(input): AsyncGenerator<DriverEvent> {
      if (!input.trigger?.threadId.startsWith("oneshot_")) heard.push(JSON.stringify(input)); // not the memory's own look at the chat
      yield { type: "text", text: "On it." };
      yield { type: "done" };
    },
    sendToolResult() {},
    inject() {},
    async cancel() {},
    async close() {},
  }) as EngineSession;

/** The agent's own tool call, through a session like the one the server opens for a command line engine. */
async function asks(d: Daemon, agentId: string, threadId: string, key: string): Promise<string> {
  const token = `vys_test_${key}`;
  insertSession(d.db as never, {
    sessionId: `ses_${key}`,
    kind: "driver",
    tokenHash: await sha256(token),
    principal: agentId,
    actingFor: "usr_olivia",
    threadId,
    startedAt: clock.t,
    expiresAt: clock.t + 3_600_000,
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
  await rpc("tools/call", { name: "tool_search", arguments: { query: "invite somebody to vyre" } });
  const r = await rpc("tools/call", { name: "use_tool", arguments: { name: "members_invites_create", arguments: { role: "rol_guest", email: `${key}@northwind.example` } } });
  const said = r.result?.structuredContent;
  assert.equal(said?.held, true, JSON.stringify(r));
  return String(said.taskId);
}

test("the person's answer wakes the agent that asked, for that person, whatever happened in between", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  const start = (): Promise<Daemon> => boot(dir, open, undefined, { session } as never);
  let d = await start();
  const pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  const turns = (threadId: string, agentId: string): Turn[] => {
    const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
    try {
      const rows = db.prepare("SELECT asker, state, error FROM engine_turns WHERE thread_id = ? AND agent_id = ? ORDER BY started_at, turn_id").all(threadId, agentId);
      return rows.map((r) => ({ asker: String(r["asker"]), state: String(r["state"]), error: r["error"] === null ? null : String(r["error"]) }));
    } finally {
      db.close();
    }
  };
  const ended = (threadId: string, agentId: string, n: number): Promise<Turn[]> =>
    waitFor(
      async () => {
        const t = turns(threadId, agentId);
        return t.length >= n && t.every((x) => x.state !== "running") ? t : null;
      },
      40_000,
      () => `${JSON.stringify(turns(threadId, agentId))}\n${hostLog(d)}`,
    );
  try {
    await connect(d);
    const pip = await newAgent(d, "Pip");
    const rio = await newAgent(d, "Rio");

    for (const { key, action, note } of [
      { key: "dana", action: "approve", note: /approved/i },
      { key: "marcus", action: "reject", note: /declined/i },
    ]) {
      clock.t += 1000;
      const { thread } = await ok(d, "threads.start", { kind: "chat", agentIds: [pip.id, rio.id], title: key });
      const threadId = String(thread.threadId);
      await ok(d, "chat.post", { threadId, body: `@Pip Invite ${key}`, mentions: [{ kind: "agent", id: pip.id }] });
      await ended(threadId, pip.id, 1);
      const taskId = await asks(d, pip.id, threadId, key);
      await ok(d, "chat.post", { threadId, body: "@Rio What is the weather?", mentions: [{ kind: "agent", id: rio.id }] });
      await ended(threadId, rio.id, 1);

      await d.stop();
      clock.t += 3 * 3_600_000;
      d = await start();

      // an admin is not the person it was asked of: no yes, and nobody goes on
      await assert.rejects(okAs(d, "usr_adam", "tasks.act", { taskId, action: "approve" }));
      const before = turns(threadId, pip.id).length;
      const from = heard.length;
      await ok(d, "tasks.act", { taskId, action, ...(action === "reject" ? { note: "Not this week" } : {}) });
      const all = await ended(threadId, pip.id, before + 1);
      assert.deepEqual(all.slice(before), [{ asker: "usr_olivia", state: "completed", error: null }], key);
      assert.equal(heard.length, from + 1, "woken once");
      assert.match(heard[from]!, note);
    }
  } finally {
    clearInterval(pumping);
    await d.stop();
  }
});
