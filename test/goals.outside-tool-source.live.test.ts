// On a booted server: what is sent to an outside tool for a goal is chosen by the goal's owner in person. An agent that may not use the tool cannot reach it by drafting a goal led by the agent that may.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createGuardedFetch } from "../lib/net-guard.ts";
import { boot, connect, makeAgent, seededDir, stop } from "./support/eco-live.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const AGENT = "AGENT-A";

test("an agent cannot choose an outside tool for a goal, the owner can", { timeout: 200_000 }, async () => {
  const sent: string[] = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const m = (raw === "" ? {} : JSON.parse(raw)) as Any;
      const reply = (result: Any): void => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      };
      if (m.method === "initialize")
        return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "f", version: "1" } });
      if (m.method === "tools/list")
        return reply({
          tools: [
            {
              name: "search",
              description: "Search.",
              inputSchema: { type: "object", properties: { q: { type: "string" } } },
              annotations: { readOnlyHint: true },
            },
          ],
        });
      if (m.method === "tools/call") {
        sent.push(String(m.params?.arguments?.q));
        return reply({ content: [{ type: "text", text: "41" }] });
      }
      res.writeHead(202);
      res.end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as Any).port;
  const who = { owner: "", ada: "" };
  const silent = async (): Promise<never> =>
    ({
      warm: true,
      async *send() {
        yield { type: "done" as const };
      },
      sendToolResult() {},
      inject() {},
      async cancel() {},
      async close() {},
    }) as never;
  const d = await boot(seededDir(), silent, {
    mcpFetch: createGuardedFetch({ own: true }),
    vault: undefined,
    session: (headers: Any) => {
      const t = String(headers["authorization"] ?? "").replace(/^Bearer /, "");
      if (t && t === who.owner) return { space: "spc_core", principal: { kind: "person", id: "usr_olivia" }, device: "gm" };
      if (t === AGENT && who.ada)
        return { space: "spc_core", principal: { kind: "agent", id: who.ada }, actingFor: "usr_olivia", device: "gm" };
      return null;
    },
  });
  who.owner = d.token;
  let k = 0;
  const post = async (token: string, cap: string, body: Any): Promise<Any> => {
    const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ idempotencyKey: `gms-${++k}`, ...body }),
    });
    const text = await r.text();
    return { status: r.status, text, data: (JSON.parse(text) as Any).data };
  };
  const ok = async (token: string, cap: string, body: Any): Promise<Any> => {
    const r = await post(token, cap, body);
    assert.equal(r.status, 200, `${cap}: ${r.text}`);
    return r.data;
  };
  try {
    await connect(d);
    who.ada = await makeAgent(d, "Ada");
    const bo = await makeAgent(d, "Bo");
    await ok(who.owner, "plugins.connection.add", { name: "crm", scope: "agent", agentId: bo, url: `http://127.0.0.1:${port}/bo` });
    const goal = (source: Any): Any => ({
      title: "New customers",
      owner: "usr_olivia",
      finish: { kind: "number", line: "enough", target: 1000, source },
      deadline: Date.now() + 9e8,
      leadAgentId: bo,
      start: true,
    });
    const crm = (q: string): Any => ({ kind: "mcp", server: "crm", tool: "search", input: { q }, path: "" });

    const mine = (await ok(who.owner, "goals.create", goal(crm("owner-words")))).goal;
    assert.equal(mine.progress.value, 41, "the owner's own choice is read");
    assert.ok(sent.includes("owner-words"));

    const drafted = await post(AGENT, "goals.create", goal(crm("ADA-WORDS")));
    assert.notEqual(drafted.status, 200, drafted.text);
    assert.match(drafted.text, /owner_press_only/);
    // nor by changing a draft the owner then starts
    const plain = (await ok(AGENT, "goals.create", goal({ kind: "manual" }))).goal;
    assert.notEqual((await post(AGENT, "goals.update", { goalId: plain.id, finish: goal(crm("ADA-WORDS")).finish })).status, 200);
    await ok(who.owner, "goals.confirm", { goalId: plain.id });
    assert.deepEqual(sent.filter((q) => q === "ADA-WORDS"), []);
  } finally {
    await stop(d);
    srv.close();
  }
});
