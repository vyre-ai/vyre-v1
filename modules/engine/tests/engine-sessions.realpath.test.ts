// The session log on the real path (lead's review, fix 3): the turn engine, the SQL message store the bridge writes (engine_messages), the SQL session log (engine_session_rows),
// the session opener and a stand-in vendor over HTTP on this machine. Two turns of one chat, the first with a tool call, and a restart between them (a new engine and a new opener
// over the same database). The second request must carry the first turn's call and result: the log was gone on from, not rebuilt from the chat. Three shapes of the agent's
// messages in the chat: its plain reply; its reply as the bridge stored it, with pointer lines appended; and a message it posted into the same chat with chat_post.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { harness, NOW } from "../fixtures/harness.ts";
import { logStore } from "../cli-sessions.ts";
import { sqlMessages } from "../projections.ts";
import { createSessionOpener, createApiTools } from "../../../agent/src/drivers/open/index.ts";
import type { McpPort, OpenAccount } from "../../../agent/src/drivers/open/index.ts";
import { createTurnEngine } from "../../../agent/src/turn-engine/index.ts";
import type { EngineAgent, SessionSpec } from "../../../agent/src/turn-engine/index.ts";
import { makeSession } from "../../../agent/src/tools/harness.ts";

const sse = (...chunks: unknown[]): string => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
const delta = (d: unknown, finish: string | null = null) => ({ id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: d, finish_reason: finish }] });

/** Chat Completions on this machine: the first completion calls `tool` with `args`, every later one answers in words. */
async function vendor(tool: string, args: string) {
  const bodies: any[] = []; // standard-ok: a test reads the untyped JSON of a request body
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      if (req.method !== "POST") {
        res.writeHead(404);
        res.end();
        return;
      }
      bodies.push(JSON.parse(Buffer.concat(parts).toString("utf8")));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        bodies.length === 1
          ? sse(
              delta({ role: "assistant", content: "Let me look. " }),
              delta({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: tool, arguments: args } }] }),
              delta({}, "tool_calls"),
            )
          : sse(delta({ role: "assistant", content: "Found 3 leads." }), delta({}, "stop"), { id: "c1", choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    bodies,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}

const intake: EngineAgent = { id: "intake", mode: "lead", model: "llama3", accountRef: "#Local" };

/** One process of the host: an engine and an opener over the shared database. A restart is a new one of these. */
let boots = 0;
function host(h: ReturnType<typeof harness>, base: string, t: ReturnType<typeof makeSession>) {
  const boot = ++boots;
  let n = 0;
  const account: OpenAccount = { ref: "#Local", driver: "local", kind: "api_key", payer: "dana", base, keyless: true };
  const mcp: McpPort = { mint: async () => { throw new Error("no MCP"); }, close: async () => undefined };
  const tools = createApiTools({ session: t.session, space: "spc_1", system: () => [{ text: "You are Intake.", stable: true }] });
  const opener = createSessionOpener({
    source: { lookup: async () => ({ kind: "unknown" }) },
    reportMiss: () => undefined,
    launcher: { spawn: async () => { throw new Error("no process"); } },
    mcp,
    apiContext: tools.context,
    own: () => true,
    api: { store: logStore(h.db, () => NOW) },
  });
  const engine = createTurnEngine({
    holder: "host:s",
    // ids unique across the two processes of one database, as mintId gives them in the host
    newId: (prefix: string) => `${prefix}_b${boot}_${++n}`,
    callTool: tools.runner,
    messages: sqlMessages(h.db, () => NOW),
    openSession: (spec: SessionSpec) => opener.openSession({ ...spec, account, traceId: "c".repeat(32) } as SessionSpec),
  });
  engine.openThread({ id: "T1", kind: "chat", starter: "dana", agents: [intake] });
  return { engine, opener };
}

async function say(g: ReturnType<typeof host>, body: string) {
  g.engine.receive({ threadId: "T1", author: { kind: "person", id: "dana" }, body });
  await g.engine.idle("T1");
  return g.engine.turns("T1").at(-1)!;
}

async function twoTurns(shape: "plain" | "pointers" | "chat_post") {
  const h = harness();
  const t = makeSession();
  const read = [...t.loaded.defaults].find((n) => {
    const d = t.loaded.catalog.byName(n);
    return d !== undefined && d.effects === "read" && d.local === "none" && n !== "tool_search";
  })!;
  const v = shape === "chat_post" ? await vendor("chat_post", JSON.stringify({ body: "Weekly report: 3 new leads." })) : await vendor(read, "{}");
  const first = host(h, v.base, t);
  try {
  const one = await say(first, "who are my newest leads?");
  assert.equal(one.state, "completed", `${shape}: ${JSON.stringify(one.error)}`);
  if (shape === "pointers")
    // the bridge stores what the agent posted with the lines of what it points at (bridge.ts pointers)
    h.db.run("UPDATE engine_messages SET body = body || ? WHERE thread_id = 'T1' AND author_kind = 'agent'", "\n\n[Attached: report.pdf (file fil_9)]");
  if (shape === "chat_post")
    // what the agent posted with chat_post reaches the chat as its own message
    sqlMessages(h.db, () => NOW).append({ id: "msg_post", threadId: "T1", author: { kind: "agent", id: "intake" }, mentions: [], depth: 0, body: "Weekly report: 3 new leads." });
  await first.opener.close();
  // the restart: a new engine and opener over the same database
  const second = host(h, v.base, t);
  const two = await say(second, "and the oldest?");
  const last = JSON.stringify(v.bodies.at(-1));
  await second.opener.close();
  return { wentOn: last.includes("call_1"), notes: two.info?.notes ?? [], requests: v.bodies.length, state: two.state };
  } finally {
    await first.opener.close().catch(() => undefined); // standard-ok: best effort by design: what failed is already handled, the comment says how
    await v.close();
  }
}

for (const shape of ["plain", "pointers", "chat_post"] as const)
  test(`after a restart the second request carries the first turn's tool call and result (the log was gone on from): ${shape}`, async () => {
    const r = await twoTurns(shape);
    console.log(`real path, ${shape}: gone on from = ${r.wentOn}, notes = ${JSON.stringify(r.notes)}, requests = ${r.requests}`);
    assert.equal(r.state, "completed");
    assert.equal(r.wentOn, true, `${shape}: ${JSON.stringify(r.notes)}`);
    assert.deepEqual(r.notes, [], `${shape}: no rebuild noted`);
  });
