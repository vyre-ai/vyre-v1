// A CLI engine remembers the tool names it was given and, resumed, reads a missing one as "the server disconnected" (told-names.ts). So no name may leave a chat's list.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createMcpServer } from "../../../agent/src/mcp/index.ts";
import type { McpCaller, McpServerDeps } from "../../../agent/src/mcp/index.ts";
import { fakeInvoke, loadGenerated } from "../../../agent/src/tools/harness.ts";
import { consumers } from "../impl.ts";
import { forgetChat, toldNames } from "../told.ts";
import type { Db } from "../projections.ts";

const g = loadGenerated();
const driver = (over: Partial<McpCaller> = {}): McpCaller => ({
  kind: "driver", sessionId: "ses_drv", space: "spc_1", principal: { kind: "agent", id: "agt_intake" }, actingFor: "usr_dana", threadId: "thr_1", runId: "run_1", traceId: "a".repeat(32), ...over,
});

function db(): Db {
  const d = new DatabaseSync(":memory:");
  return {
    all: (sql: string, ...a: unknown[]) => d.prepare(sql).all(...(a as never[])),
    run: (sql: string, ...a: unknown[]) => d.prepare(sql).run(...(a as never[])),
  } as unknown as Db;
}

interface Answer {
  result?: { tools?: Array<{ name: string; description: string }>; isError?: boolean };
  error?: unknown;
}

/** One server process over a database that outlives it. */
function server(store: Db, caller: McpCaller, rules: () => McpCaller["rules"] = () => undefined) {
  const deps: McpServerDeps = {
    catalog: g.catalog, defaults: g.defaults, invoke: fakeInvoke(g.caps).invoke, toldNames: toldNames(store),
    open: async () => caller, rulesFor: async () => rules() ?? {},
  };
  const s = createMcpServer(deps);
  let n = 0;
  const rpc = async (method: string, params?: unknown) =>
    JSON.parse((await s.handle({ method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, ...(params ? { params } : {}) }) })).body) as Answer;
  return {
    list: async () => new Map<string, string>((await rpc("tools/list")).result!.tools!.map((t) => [t.name, t.description])),
    said: async (name: string) => JSON.stringify(await rpc("tools/call", { name, arguments: {} })),
    refused: async (name: string, args: unknown = {}) => { const r = await rpc("tools/call", { name, arguments: args }); return r.error !== undefined || r.result?.isError === true; },
  };
}
const off = (d: string | undefined): boolean => d?.startsWith("Not available to you") === true;

test("a tool found by searching is still listed, as itself, after a restart", async () => {
  const store = db();
  const a = server(store, driver());
  const before = await a.list();
  const extra = g.catalog.all.find((t) => g.defaults.has(t.name) && !before.has(t.name))!;
  await a.refused("tool_search", { query: extra.name.replaceAll("_", " ") });
  const grown = await a.list();
  const found = [...grown.keys()].filter((n) => !before.has(n));
  assert.ok(found.length > 0, "the search added tools");
  const b = server(store, driver());
  const after = await b.list();
  for (const n of grown.keys()) assert.equal(after.get(n), grown.get(n), n);
  // shown as ready, so a first call is not told to search again
  for (const n of found) assert.doesNotMatch(await b.said(n), /not_loaded|tool_search first/, n);
});

test("a tool an owner takes away keeps its name, says it is not available, and is still refused", async () => {
  const store = db();
  let deny: string[] = [];
  const s = server(store, driver(), () => (deny.length ? { deny } : {}));
  const before = await s.list();
  assert.ok(before.has("records_query") && !off(before.get("records_query")));
  // it works while allowed, so the refusal below is the taking away and nothing else
  assert.equal(await s.refused("records_query", { type: "company" }), false);
  deny = ["records_query"];
  const after = await server(store, driver(), () => ({ deny })).list();
  assert.ok(off(after.get("records_query")), "still named, and says so");
  assert.equal(await server(store, driver(), () => ({ deny })).refused("records_query", { type: "company" }), true);
});

test("switching to Plan and back takes no name away", async () => {
  const store = db();
  const auto = await server(store, driver()).list();
  const plan = await server(store, driver({ mode: "plan", planMode: true })).list();
  for (const n of auto.keys()) assert.ok(plan.has(n), n);
  // a tool that sends or changes is there by name only: the stub, never its real definition
  for (const n of plan.keys()) {
    const t = g.catalog.byName(n);
    if (t && (t.planMode === "blocked" || t.effects === "outward")) assert.ok(off(plan.get(n)), n);
  }
  assert.equal(await server(store, driver({ mode: "plan", planMode: true })).refused("records_create"), true);
  const back = await server(store, driver()).list();
  for (const n of auto.keys()) assert.equal(back.get(n), auto.get(n), n);
});

test("a name that left the product stays as a stub in its own chat only, and calling it fails", async () => {
  const store = db();
  toldNames(store).add("thr_1|agt_intake|cli", ["gone_tool"]);
  const s = server(store, driver());
  assert.ok(off((await s.list()).get("gone_tool")));
  assert.equal(await s.refused("gone_tool"), true);
  assert.equal((await server(store, driver({ threadId: "thr_2" })).list()).has("gone_tool"), false);
});

test("an erased chat keeps no tool names, and the others keep theirs", () => {
  const store = db();
  const told = toldNames(store);
  for (const key of ["thr_1|agt_intake|cli", "thr_1|agt_books|codex", "thr_10|agt_intake|cli"]) told.add(key, ["files_write"]);
  consumers["mcp.thread_erased"].run({ db: store } as never, { payload: { threadId: "thr_1" } });
  assert.deepEqual(told.get("thr_1|agt_intake|cli"), []);
  assert.deepEqual(told.get("thr_1|agt_books|codex"), []);
  assert.deepEqual(told.get("thr_10|agt_intake|cli"), ["files_write"]);
});

test("a chat that was erased gets no names back, even from an assistant still connected to it", async () => {
  const store = db();
  const open = server(store, driver());
  const other = server(store, driver({ threadId: "thr_2" }));
  await open.list();
  await other.list();
  const rows = (thread: string) => store.all("SELECT name FROM mcp_told_names WHERE chat_key LIKE ?", `${thread}|%`).length;
  assert.ok(rows("thr_1") > 0 && rows("thr_2") > 0, "both chats have names");
  forgetChat(store, "thr_1");
  const still = await open.list();
  assert.ok(still.size > 0, "the connected assistant still gets its list");
  assert.equal(rows("thr_1"), 0, "nothing is written back for the erased chat");
  assert.ok(rows("thr_2") > 0, "another chat keeps its names");
});
