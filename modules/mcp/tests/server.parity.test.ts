// Agent parity (ARCH 3.7 output 6, 6.7; spec "native"): the tools the MCP server can offer are exactly the capabilities that have an MCP surface plus the agentTools wrappers, minus the
// capabilities that opt out of agents; and what the mcp module's own capabilities report matches what the server serves.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toolSearch, toolDescribe, toolsList, toolsetsList, health } from "../handlers/server.ts";
import { harness } from "../fixtures/harness.ts";
import { createHash } from "node:crypto";
import { loadGenerated as moduleGenerated, registryHash } from "../projections.ts";
import { connectCardOn, isConnectCap } from "../../../lib/connect-switch.ts";
import { createMcpServer, outsideAllows } from "../../../agent/src/mcp/index.ts";
import type { McpCaller } from "../../../agent/src/mcp/index.ts";
import { fakeInvoke, loadGenerated } from "../../../agent/src/tools/harness.ts";
import type { McpToolRow } from "../../../agent/src/tools/types.ts";

// the connect card is on by default from rc.29 (lib/connect-switch.ts): the counts below are derived for both states, and the first tests run with the card OFF (VYRE_CONNECT_CARD=0, set before the lists load) so
// the off numbers are the ones checked; the last test turns it on and checks the whole generated list
process.env["VYRE_CONNECT_CARD"] = "0";
const read = (f: string): string => readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8");
interface Cap {
  name: string;
  v: number;
  module: string;
  caller?: string;
  effects: string;
  surfaces?: { mcp?: { toolset: string }; agent?: boolean };
}
const reg = JSON.parse(read("generated/registry.json")) as {
  capabilities: Cap[];
  agentTools: Array<{ name: string; cap?: string }>;
};
const tools = (JSON.parse(read("generated/mcp-tools.json")) as { tools: McpToolRow[] }).tools;
const g = loadGenerated();

const optedOut = new Set(reg.capabilities.filter((c) => c.surfaces?.agent === false).map((c) => c.name));
const mcpCaps = new Set(
  reg.capabilities.filter((c) => c.surfaces?.mcp !== undefined && !optedOut.has(c.name)).map((c) => c.name),
);
// The connect card is off by default (lib/connect-switch.ts, VYRE_CONNECT_CARD): the tools that back a connect capability are generated but not offered while it is off.
// The names are derived from the generated list, never typed, so a new connect tool changes both counts by itself.
const connectTools = tools.filter((t) => isConnectCap(t.cap as string));
const offeredWith = (cardOn: boolean): number => (cardOn ? tools.length : tools.length - connectTools.length);
const wrapped = new Set(
  reg.agentTools.flatMap((a) => (a.cap !== undefined ? [a.cap] : [])).filter((c) => !optedOut.has(c)),
);

test("the tool list is the capability list: every MCP capability and every agentTools wrapper has a tool, nothing else does, names are unique", () => {
  const names = tools.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "tool names are unique");
  const toolCaps = new Set(tools.map((t) => t.cap));
  for (const c of mcpCaps) assert.ok(toolCaps.has(c), `capability ${c} has an MCP surface and no tool`);
  for (const c of wrapped) assert.ok(toolCaps.has(c), `agentTools wrapper for ${c} has no tool`);
  for (const c of toolCaps)
    assert.ok(
      mcpCaps.has(c as string) || wrapped.has(c as string),
      `tool for ${String(c)} has neither an MCP surface nor an agentTools entry`,
    );
  for (const c of optedOut) assert.ok(!toolCaps.has(c), `${c} opted out of agents and still has a tool`);
  assert.equal(g.catalog.all.length, tools.length, "the catalog joins every generated tool with its capability");
});

test("agent-optout is exactly the automation plumbing and the provider check, and pre-auth capabilities are never tools", () => {
  // the Connector builder grant and status are a person's decision about an agent, so no agent holds them as tools; and
  // deleting an imported coding session, and signing in to a remote MCP server, are the person's own act, never an agent's;
  // clipping a page into Notes is Vyre for Chrome's own act; everything else a person does with a note their agent does too, and deleting, sharing and handing over wait for a yes (28 Dec 2026)
  // Redaction for AI is a person's decision about what agents see (l-redact): a file's agent access, its marks list and placing or removing a mark, the review, Preview as agent, the folder's
  // badges, finding what to redact and putting a request aside; an agent asks with files.redact.request and reads the redacted rendition
  // host-side steps an Automation runs for itself (its HTTP step, its AI step) and the label check of an AI step's records: an agent reaches the same ends through its own tools (docs/frozen/agent-tools.md)
  // a Chrome watch is the person's own: they save, remove, pause and check it from the Watch sheet in Vyre for Chrome (l-chrome2b); an agent lists watches and reports a reading with its tools
  // a Save as a note offer is answered by the person it was offered to (l-learn2): Save makes their own private note, so no agent answers it for them; an agent offers with chat.note_offer.make
  // whether other agents may hand work to an agent is a person's decision with Manage on it (l-share2), never an agent's own
  // handing an item to another owner is the owner's own act (l-share2); a Talk key and a Talk session are a person's own voice set-up (l-voice21), and Read aloud is a person's own press: it spends the Space's voice key
  // how long one turn may run before it stops to ask is a person's rule, never an agent's (engine/handlers/checkpoint.ts)
  // the quiet "Merged" line is left by the person who merged, from the merge record (l-crews), never by an agent
  // what Watchdog keeps an eye on is a person's rule: an agent may read the rules, never add or remove one
  // the shell gathers a page's first reads and marks a chat open on its own, so those calls are not agent tools
  assert.deepEqual([...optedOut].sort(), [
    "access.agents_can_call.set",
    "access.connector_builder.grant",
    "access.connector_builder.status",
    "access.make_owner",
    "access.provider_check",
    "access.reach_grant",
    "agents.line",
      "agents.role_line.replace", // only the server asks who a helper spends for
    "automations.http_read",
    "automations.http_send",
    "automations.watches.check",
    "automations.watches.remove",
    "automations.watches.save",
    "chat.board_line", // only Vyre speaks as Vyre
    "chat.connect_line",
    "chat.crew_line",
    "chat.home_question", // Home shows a person the question their own Assistant waits on; an agent asks its own with chat.post
    "chat.note_offer.answer",
    "chat.own_thread", // only the engine opens the thread of a job typed on Home
    "chat.rule_line", // only Vyre speaks as Vyre
    "chat.talk", // only the server asks where a talk starts
    "chat.to_assistant", // a person says it to their own Assistant; an agent has chat.post
    "chat.waiting_line",
    "connections.approve_hosts",
    "dashboard.answer", // whether a connected app matters to the business is the person's own answer
    "engine.checkpoint.set",
    "engine.mcp.oauth_complete",
    "engine.mcp.oauth_start",
    "engine.mcp.oauth_status",
    "engine.spend.agent_gate", // only the server asks, before an answer
    "engine.spend.ask_raise",
    "engine.spend.charge",
    "engine.spend.limit",
    "engine.spend.limits_of",
    "engine.spend.record_tool",
    "engine.spend.used",
    "engine.step_turn",
    "engine.swarm.claim", // chat.helper.start asks it whether a running swarm covers the start
    "engine.swarm.stop", // stopping a swarm is the press of the person who started it, or an admin
    "files.agent_access.set",
    "files.agent_states",
    "files.agent_view",
    "files.marks.list",
    "files.marks.place",
    "files.marks.remove",
    "files.redact.detect",
    "files.redact.later",
    "files.review",
    // the goal budget card, its pending raise and the project's goal budgets are server-only reads and writes of the budget door (K9), never an agent's tools
    "goals.budget_card",
    "goals.of_task", // only the money count asks
    "goals.pending_raise",
    "goals.project_budgets",
    // asked by the notices, to know whether a night question may ring
    "goals.quiet_until",
    "home.opened",
    "home.page",
    "home.undo_item",
    "huddles.beat",
    "huddles.guest_act",
    "huddles.guest_view",
    "huddles.ice",
    "huddles.relay_check",
    "huddles.relay_secret",
    "huddles.signal",
    "notes.clip",
    "notifications.act",
    "notifications.urgent_words.get",
    "notifications.urgent_words.set",
    "plugins.connection.checked",
    "sessions.delete",
    "sessions.file_waiting", // filing what waited for a license code is the person's move, as the import was
    "sessions.import_folder", // what somebody set up on their own computer is brought in by that person only
    "sessions.learn", // what a person's old chats say about them is asked for by that person only
    "sessions.make_project", // the one press that makes a project of a brought chat is the person's
    "sessions.old_work", // the same answer, for their Home
    "sessions.propose_project", // and so is asking for the list first
    "sessions.settle_work", // and which of it they have dealt with is theirs to say
    // the key and address an approval names when an agent picks a key for a skill: the server only
    "skills.key_sends",
    "talk.connect",
    "talk.disconnect",
    "talk.read_aloud",
    "talk.session",
    "talk.session_end",
    "talk.space.connect",
    "talk.space.disconnect",
    "talk.speak",
    "threads.assign_project",
    "threads.fold",
    // a person's one main chat with an agent is opened by that person; threads.main refuses everybody else
    "threads.main",
    "threads.promote",
    // a person turns it on in their own chat; it can cost a model call, and no agent ever does
    "threads.set_pick_who",
    "threads.set_reach",
    "threads.settle_replies",
    "vault.connect_card.ask_admin",
    "vault.connect_card.disconnect",
    "vault.connect_card.get",
    "vault.connect_card.line",
    "vault.connect_card.may_discard",
    "vault.connect_card.options",
    "vault.connect_card.reopen",
    "vault.connect_card.submit",
    "vault.item.discard_new",
    "vault.item.rotate_field",
    "vault.key_expiry.sweep",
    // the old keys of removed AI accounts are listed and wiped on their own owner's press (core, 751)
    "vault.leftover_keys.list",
    "vault.leftover_keys.wipe",
    "vault.watch_run",
    "watchdog.rules.add",
    "watchdog.rules.remove",
  ]); // plugins.connection.checked: the host's record of what a connection last did (l-connections), never an agent's
  const pre = reg.capabilities.filter((c) => c.caller === "anonymous" || c.caller === "pending").map((c) => c.name);
  assert.ok(pre.length >= 10);
  const toolCaps = new Set(tools.map((t) => t.cap));
  for (const c of pre) assert.ok(!toolCaps.has(c), `${c} is pre-auth and must not be an agent tool`);
});

test("the default listed set is in the catalog; everything else is found with tool_search", () => {
  for (const n of g.defaults) assert.ok(g.catalog.byName(n), `default tool ${n} exists`);
  assert.ok(g.defaults.size >= 55 && g.defaults.size <= 65, `${g.defaults.size} default tools`);
  assert.ok(g.defaults.has("tool_search"));
  assert.ok(
    ![...g.defaults].some((n) => g.catalog.byName(n)!.toolset === "engineer"),
    "the engineer toolset is never in the default list",
  );
});

test("mcp.toolsets.list counts every toolset from the generated list, and engineer is allowed only with engineer.mcp", () => {
  const hn = harness();
  const out = toolsetsList(hn.ctx, {});
  assert.equal(connectCardOn(), false, "set to 0 above: the connect card is off");
  assert.equal(
    out.toolsets.reduce((n, t) => n + t.tools, 0),
    offeredWith(false),
  );
  assert.equal(
    out.toolsets.reduce((n, t) => n + t.listed, 0),
    g.defaults.size,
  );
  for (const t of out.toolsets) {
    assert.equal(
      t.tools,
      tools.filter((x) => x.toolset === t.toolset && !isConnectCap(x.cap as string)).length,
      t.toolset,
    );
    assert.equal(t.allowed, true);
  }
  hn.allowOnly((a) => a.perm !== "engineer.mcp");
  const noEng = toolsetsList(hn.ctx, {});
  assert.equal(noEng.toolsets.find((t) => t.toolset === "engineer")?.allowed, false);
  assert.equal(noEng.toolsets.filter((t) => !t.allowed).length, 1);
});

test("mcp.tools.list: the default set, or with includeDeferred every tool the caller may use (engineer only with engineer.mcp)", () => {
  const hn = harness();
  const def = toolsList(hn.ctx, {});
  assert.equal(def.total, g.defaults.size);
  assert.deepEqual(new Set(def.tools.map((t) => t.name)), g.defaults);
  assert.ok(def.tools.every((t) => t.deferred === false));
  const all = toolsList(hn.ctx, { includeDeferred: true });
  assert.equal(all.total, offeredWith(false));
  assert.equal(all.tools.filter((t) => t.deferred).length, offeredWith(false) - g.defaults.size);
  hn.allowOnly((a) => a.perm !== "engineer.mcp");
  const noEng = toolsList(hn.ctx, { includeDeferred: true });
  assert.equal(
    noEng.total,
    offeredWith(false) - tools.filter((t) => t.toolset === "engineer" && !isConnectCap(t.cap as string)).length,
  );
  assert.ok(noEng.tools.every((t) => t.toolset !== "engineer"));
  const files = toolsList(hn.ctx, { toolset: "files", includeDeferred: true });
  assert.ok(files.tools.length > 20 && files.tools.every((t) => t.toolset === "files"));
});

test("with the connect card on, the connect tool is offered too, and the count is the whole generated list", () => {
  const was = process.env["VYRE_CONNECT_CARD"];
  process.env["VYRE_CONNECT_CARD"] = "1";
  try {
    const hn = harness();
    assert.equal(connectCardOn(), true);
    assert.equal(
      toolsetsList(hn.ctx, {}).toolsets.reduce((n, t) => n + t.tools, 0),
      offeredWith(true),
    );
    assert.equal(toolsList(hn.ctx, { includeDeferred: true }).total, tools.length);
    assert.equal(tools.length - offeredWith(false), connectTools.length);
    assert.ok(connectTools.length > 0 && connectTools.every((t) => t.cap !== "vault.item.discard_new"));
  } finally {
    if (was === undefined) delete process.env["VYRE_CONNECT_CARD"];
    else process.env["VYRE_CONNECT_CARD"] = was;
  }
});

test("mcp.tool.search and describe return the schemas, search respects the limit and toolset, describe skips what the caller may not see", () => {
  const hn = harness();
  const found = toolSearch(hn.ctx, { query: "mail send draft", limit: 5 });
  assert.ok(found.tools.length > 0 && found.tools.length <= 5);
  assert.ok(
    found.tools.every((t) => t.deferred && t.input !== undefined && t.summary.length > 0),
    "search finds deferred tools, with their schemas",
  );
  const inFiles = toolSearch(hn.ctx, { query: "file", toolset: "files" });
  assert.ok(inFiles.tools.every((t) => t.toolset === "files"));
  assert.deepEqual(toolSearch(hn.ctx, { query: "   " }).tools, []);
  const names = [found.tools[0]!.name, "records_query", "no_such_tool"];
  const d = toolDescribe(hn.ctx, { names });
  assert.deepEqual(
    d.tools.map((t) => t.name),
    [found.tools[0]!.name, "records_query"],
  );
  hn.allowOnly((a) => a.perm !== "engineer.mcp");
  const eng = tools.find((t) => t.toolset === "engineer")!;
  assert.deepEqual(toolDescribe(hn.ctx, { names: [eng.name] }).tools, []);
});

test("the capability and the server agree: tool_search over MCP finds what mcp.tool.search finds, for a caller without engineer.mcp", async () => {
  const hn = harness();
  hn.allowOnly((a) => a.perm !== "engineer.mcp");
  const caller: McpCaller = {
    kind: "driver",
    sessionId: "ses_d",
    space: "spc_1",
    principal: { kind: "agent", id: "agt_intake" },
    actingFor: "usr_dana",
    threadId: "thr_1",
  };
  const server = createMcpServer({
    catalog: g.catalog,
    defaults: g.defaults,
    invoke: fakeInvoke(g.caps).invoke,
    open: async () => caller,
  });
  let n = 0;
  for (const query of ["invoice", "record history", "browser", "calendar event", "github pull request"]) {
    const r = await server.handle({
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++n,
        method: "tools/call",
        params: { name: "tool_search", arguments: { query } },
      }),
    });
    const over = (JSON.parse(r.body) as any).result.structuredContent.data.tools.map((t: any) => t.name) as string[];
    const cap = toolSearch(hn.ctx, { query }).tools.map((t) => t.name);
    // a CLI engine is shown a short list, so its search also finds default tools that are not on it: those set aside, the two rank the rest alike
    const rest = over.filter((n) => !g.defaults.has(n));
    assert.deepEqual(rest, cap.slice(0, rest.length), `search for "${query}"`);
  }
});

test("an outside agent's list is the default set cut by what stays with people, plus use_tool and agents_next", async () => {
  const caller: McpCaller = {
    kind: "outside",
    sessionId: "ses_o",
    space: "spc_1",
    principal: { kind: "agent", id: "agt_cc" },
    actingFor: "usr_dana",
  };
  const server = createMcpServer({
    catalog: g.catalog,
    defaults: g.defaults,
    invoke: fakeInvoke(g.caps).invoke,
    open: async () => caller,
  });
  const r = await server.handle({
    method: "POST",
    headers: { authorization: "Bearer t" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const listed = new Set(((JSON.parse(r.body) as any).result.tools as Array<{ name: string }>).map((t) => t.name));
  const expected = new Set([
    ...[...g.defaults].filter((n) => outsideAllows(g.catalog.byName(n)!)),
    "use_tool",
    "agents_next",
  ]);
  assert.deepEqual(listed, expected);
  for (const n of listed) {
    if (n === "use_tool") continue;
    const t = g.catalog.byName(n)!;
    assert.ok(!["vault", "terminal", "computer", "engineer"].includes(t.toolset), `${n} (${t.toolset}) listed`);
    assert.equal(t.local, "none", `${n} runs on a machine of ours`);
  }
});

test("mcp.health reports the registry hash served, the live sessions and whether this host runs the endpoint", async () => {
  const hn = harness();
  const out = await health(hn.ctx, {});
  assert.equal(out.registryHash, createHash("sha256").update(read("generated/registry.json")).digest("hex"));
  assert.equal(out.registryHash, await registryHash());
  assert.equal(out.sessions, 0);
  assert.equal(out.state, "degraded", "no MCP endpoint bound on a bare test host");
  assert.ok(out.detail);
});

test("the real default, with the variable unset, is what lib/connect-switch.ts says it is: the card is on (rc.29), off only for 0, off or false, and the tools offered follow", () => {
  const was = process.env["VYRE_CONNECT_CARD"];
  delete process.env["VYRE_CONNECT_CARD"];
  try {
    assert.equal(connectCardOn(), true, "unset means on");
    for (const off of ["0", "off", "false", "OFF"]) {
      process.env["VYRE_CONNECT_CARD"] = off;
      assert.equal(connectCardOn(), false, `${off} turns it off`);
    }
    for (const on of ["1", "on", "true", ""]) {
      process.env["VYRE_CONNECT_CARD"] = on;
      assert.equal(connectCardOn(), true, `"${on}" leaves it on`);
    }
    delete process.env["VYRE_CONNECT_CARD"];
    const hn = harness();
    assert.equal(toolsList(hn.ctx, { includeDeferred: true }).total, offeredWith(true));
  } finally {
    if (was === undefined) delete process.env["VYRE_CONNECT_CARD"];
    else process.env["VYRE_CONNECT_CARD"] = was;
  }
});
