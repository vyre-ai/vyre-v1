// An agent's "may not use" and "only these" hold on a CLI engine's MCP session (Claude Code, Codex, Grok): set with agents.update, tried through a real session on a booted daemon.
import assert from "node:assert/strict";
import test from "node:test";
import { boot, call, connect, makeAgent, scriptedModel, seededDir } from "./support/live.ts";
import { as, join } from "./support/people.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";
import { insertSession, sha256 } from "../modules/mcp/projections.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A session like the one the host opens for a CLI engine, and the two calls a model makes through it. */
async function session(d: Daemon, agentId: string, key: string) {
  const started = await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-start` });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  // the row mcp.session.mint writes; only the server may call that capability, so a test writes it itself
  const token = `vys_test_${key}`;
  insertSession(d.db as never, {
    sessionId: `ses_${key}`,
    kind: "driver",
    tokenHash: await sha256(token),
    principal: agentId,
    actingFor: "usr_olivia",
    threadId: started.data.thread.threadId,
    startedAt: Date.now(),
    expiresAt: Date.now() + 3_600_000,
    calls: 0,
  });
  let n = 0;
  const rpc = async (method: string, params: Json): Promise<Json> => {
    const r = await fetch(`${d.url}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
    });
    const answer = (await r.json()) as Json;
    assert.ok(answer.result, `${method} came back without a result: ${r.status} ${JSON.stringify(answer).slice(0, 600)}`);
    return answer;
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "engine", version: "1" } });
  return {
    hook: async (tool: string): Promise<string | null> =>
      (await rpc("vyre/hook", { event: "PreToolUse", payload: { tool_name: tool, tool_input: tool === "Bash" ? { command: "ls" } : {} } })).result.block,
    listed: async (): Promise<string[]> => ((await rpc("tools/list", {})).result.tools as Json[]).map((t) => t.name),
    described: async (): Promise<Map<string, string>> => new Map(((await rpc("tools/list", {})).result.tools as Json[]).map((t) => [t.name, t.description])),
    tool: async (name: string, args: Json = {}): Promise<Json> => (await rpc("tools/call", { name, arguments: args })).result,
  };
}

const refused = (r: Json): boolean => r.isError === true && /agent/i.test(JSON.stringify(r)) && /may not|not allowed|allowed/i.test(JSON.stringify(r));
const SCRIPT = { script: "return 1" };
const SEARCH = { type: "company" };

test("a forbidden tool is not listed and not run, also by a script, and a change counts in a session already open", async () => {
  const d = await boot(seededDir(), null);
  try {
    const id = await makeAgent(d, "Barred", "You answer intake questions.");
    const s = await session(d, id, "barred");
    const before = await s.listed();
    assert.ok(before.includes("run_script") && before.includes("records_query"), before.join(" "));
    assert.ok(!refused(await s.tool("records_query", SEARCH)), "allowed before the setting");

    const set = await call(d, "agents.update", { agentId: id, patch: { toolsDenied: ["run_script", "records"] }, idempotencyKey: "deny-1" });
    assert.equal(set.status, 200, JSON.stringify(set.data));

    // the open chat was given these names, so it keeps them (agent/src/mcp/told-names.ts), marked as closed; a new chat never gets them
    const told = await s.described();
    for (const name of ["run_script", "records_query"]) assert.match(told.get(name) ?? "", /^Not available to you/, name);
    const fresh = await (await session(d, id, "barred-fresh")).listed();
    assert.ok(!fresh.includes("run_script") && !fresh.includes("records_query"), fresh.join(" "));
    assert.ok(refused(await s.tool("run_script", SCRIPT)), "scripts are barred");
    assert.ok(refused(await s.tool("records_query")), "records are barred");
    assert.ok(refused(await s.tool("use_tool", { name: "records_query", arguments: {} })), "also through use_tool");
  } finally {
    await d.stop();
  }
});

test("only these: what the list names runs, nothing else does", async () => {
  const d = await boot(seededDir(), null);
  try {
    const id = await makeAgent(d, "Narrow", "You answer intake questions.", { toolsAllowed: ["records"] });
    const s = await session(d, id, "narrow");
    assert.ok(refused(await s.tool("run_script", SCRIPT)), "a script is not in the list");
    assert.ok(!refused(await s.tool("records_query", SEARCH)), "what is in the list still runs");

  } finally {
    await d.stop();
  }
});

test("the engine's own terminal is refused at its hook, also when the setting changes in a session already open", async () => {
  const d = await boot(seededDir(), null);
  try {
    const id = await makeAgent(d, "Hooked", "You answer intake questions.");
    const s = await session(d, id, "hooked");
    assert.equal(await s.hook("Bash"), null);
    const set = await call(d, "agents.update", { agentId: id, patch: { toolsDenied: ["terminal"] }, idempotencyKey: "deny-hook" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    assert.match(String(await s.hook("Bash")), /may not use/);
    assert.equal(await s.hook("Read"), null);
  } finally {
    await d.stop();
  }
});

withOutsideSpace("an outside agent is held to its lists too, and can still fetch its next job", async (s, owner, mcp) => {
  const c = new Client(mcp);
  const { agentId } = await signIn(s, c, owner);
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const listed = async (): Promise<string[]> => (await c.rpc("tools/list")).json.result.tools.map((t: Json) => t.name);
  assert.ok((await listed()).includes("tasks_create"));
  const set = await s.call("agents.update", owner, { agentId, patch: { toolsAllowed: ["records"] }, idempotencyKey: "outside-only" });
  assert.equal(set.status, 200, JSON.stringify(set.json));
  const names = await listed();
  assert.ok(names.includes("agents_next") && !names.includes("tasks_create"), names.join(" "));
  const made = await c.tool("tasks_create", { title: "Draft", assigned: { kind: "person", id: "usr_olivia" }, idempotencyKey: "o-1" });
  assert.equal(made.json.result.isError, true, JSON.stringify(made.json.result));
});

// ---- names written the 1.0 way, and slips ------------------------------------------------------------------------------------------------------------------------------

/** What 1.0 left on disk: names its lock never matched, written straight into the record. */
function asOld(d: Daemon, agentId: string, tools: { allowed?: string[]; denied?: string[] }): void {
  const row = d.db!.all("SELECT config, tomlText FROM agents_agent WHERE id = ?", agentId)[0] as { config: string; tomlText: string };
  const config = { ...(JSON.parse(row.config) as Json), toolsAllowed: tools.allowed ?? [], toolsDenied: tools.denied ?? [] };
  const list = (v: string[]): string => `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
  const toml = `${row.tomlText.replace(/\n\[tools\][^[]*(\[[^\n]*\]\n[^[]*)*/, "\n")}\n[tools]\nallowed = ${list(tools.allowed ?? [])}\ndenied = ${list(tools.denied ?? [])}\n`;
  d.db!.run("UPDATE agents_agent SET config = ?, tomlText = ? WHERE id = ?", JSON.stringify(config), toml, agentId);
}

const lists = async (d: Daemon, agentId: string): Promise<{ allowed: string[]; denied: string[] }> => {
  const a = (await call(d, "agents.get", { agentId })).data.agent;
  return { allowed: a.toolsAllowed, denied: a.toolsDenied };
};
const asks = (d: Daemon): { id: string; title: string; summary: string; state: string }[] =>
  d.db!.all("SELECT id, title, summary, state FROM tasks_core WHERE title LIKE ?", "%agents%tool%") as never;
async function until(d: Daemon, what: string, ok: () => Promise<boolean> | boolean): Promise<void> {
  for (let k = 0; k < 200; k++) {
    if (await ok()) return;
    await d.hooks?.pump?.();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(what);
}

test("a limit written the 1.0 way holds, and only the owner turns on what an only-these list meant", async () => {
  const dir = seededDir();
  let d = await boot(dir, null);
  try {
    const nils = await makeAgent(d, "Nils", "You answer intake questions.");
    const odile = await makeAgent(d, "Odile", "You draft letters.");
    // The events of making the two are read first: a late one would put the settings file's first text back over what is written below.
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, nils, { denied: ["records.query", "files_read", "nothing.like.this"] });
    asOld(d, odile, { allowed: ["records.query", "files.read", "files_list"] });

    const n1 = await session(d, nils, "nils1");
    assert.ok(refused(await n1.tool("records_query", SEARCH)), "the block holds before anything is rewritten");
    const o1 = await session(d, odile, "odile1");
    assert.ok(refused(await o1.tool("records_query", SEARCH)), "an only-these list opens nothing by itself");

    await d.stop();
    d = await boot(dir, null);
    await until(d, "the blocks are written the new way", async () => (await lists(d, nils)).denied.includes("records_query"));
    assert.deepEqual((await lists(d, nils)).denied, ["records_query", "files_read", "nothing.like.this"]);
    await until(d, "the owner is asked", () => asks(d).some((t) => /Odile/.test(t.summary)));
    assert.deepEqual((await lists(d, odile)).allowed, ["records.query", "files.read", "files_list"], "nothing is given before the yes");
    const o2 = await session(d, odile, "odile2");
    assert.ok(refused(await o2.tool("records_query", SEARCH)), "still closed after the update");
    const ask = asks(d).find((t) => /Odile/.test(t.summary))!;
    assert.match(ask.summary, /read records/);
    const told = d.db!.all("SELECT id FROM tasks_core WHERE summary LIKE ?", "%nothing.like.this%");
    assert.equal(told.length, 1, "the owner hears of a name Vyre does not know");

    const pressed = await o2.tool("tasks_transition", { taskId: ask.id, to: "done" });
    assert.ok(pressed.isError === true, "the agent cannot say yes for its owner: " + JSON.stringify(pressed));

    await d.stop();
    d = await boot(dir, null);
    const done = await call(d, "tasks.transition", { taskId: ask.id, to: "done", idempotencyKey: "yes-1" });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    await until(d, "the yes turns them on", async () => (await lists(d, odile)).allowed.includes("records_query"));
    assert.deepEqual((await lists(d, odile)).allowed, ["records_query", "files_read", "files_list"]);
    const o3 = await session(d, odile, "odile3");
    assert.ok(!refused(await o3.tool("records_query", SEARCH)), "it runs after the yes");
    assert.ok(refused(await o3.tool("run_script", SCRIPT)), "and nothing else does");
    assert.equal(asks(d).length, 1, "one question, asked once");
  } finally {
    await d.stop();
  }
});

test("a slip in the settings file still forbids, also after an older version comes back", async () => {
  const d = await boot(seededDir(), null);
  try {
    const id = await makeAgent(d, "Slip", "You answer intake questions.", { toolsDenied: ["web"] });
    const toml = (denied: string): string => `name = "Slip"\n\n[tools]\ndenied = ${denied}\n`;
    const checked = await call(d, "agents.config.validate", { agentId: id, toml: toml(`["Records"]`) });
    assert.ok(checked.data.errors.some((e: Json) => /Did you mean "records"/.test(e.message)), JSON.stringify(checked.data));

    const saved = await call(d, "files.write", { fileId: String((d.db!.all("SELECT tomlFileId FROM agents_agent WHERE id = ?", id)[0] as Json).tomlFileId), content: { text: toml(`["Records", "Bash"]`) }, idempotencyKey: "slip-1" });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    await until(d, "the file is read", async () => (await lists(d, id)).denied.includes("Records"));
    const s = await session(d, id, "slip");
    assert.ok(refused(await s.tool("records_query", SEARCH)), "Records forbids records");
    assert.ok((await s.hook("Bash")) !== null, "Bash forbids the terminal");

    const set = await call(d, "agents.update", { agentId: id, patch: { toolsDenied: ["records.query"] }, idempotencyKey: "slip-2" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    assert.deepEqual((await lists(d, id)).denied, ["records_query"], "saved the new way");

    const back = await call(d, "agents.restore_version", { agentId: id, versionId: saved.data.versionId, idempotencyKey: "slip-3" });
    assert.equal(back.status, 200, JSON.stringify(back.data));
    assert.deepEqual((await lists(d, id)).denied, ["Records", "Bash"], "the older version is back as it was written");
    const older = await session(d, id, "slip-older");
    assert.ok(refused(await older.tool("records_query", SEARCH)), "and it still forbids");
    assert.ok((await older.hook("Bash")) !== null);
  } finally {
    await d.stop();
  }
});

// ---- the same question, in the chat ------------------------------------------------------------------------------------------------------------------------------------

const answers = scriptedModel(async function* () {
  yield { type: "text", text: "I can not read records here." };
});

test("the owner is offered the same question under the agent's answer, once per chat, and nobody else is", async () => {
  const dir = seededDir();
  let d = await boot(dir, answers);
  try {
    await connect(d);
    const mine = await makeAgent(d, "Odile", "You draft letters.");
    const theirs = await makeAgent(d, "Ines", "You draft letters.");
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, mine, { allowed: ["records.query"] });
    asOld(d, theirs, { allowed: ["records.query"] });
    d.db!.run("UPDATE agents_agent SET ownerId = ? WHERE id = ?", "usr_mia", theirs);
    await d.stop();
    d = await boot(dir, answers);
    await until(d, "the owner is asked", () => asks(d).some((t) => /Odile/.test(t.summary)));
    const ask = asks(d).find((t) => /Odile/.test(t.summary))!;

    let n = 0;
    const talk = async (agentId: string): Promise<{ said: () => Promise<void>; cards: () => Promise<Json[]> }> => {
      const threadId = (await call(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `t-${++n}` })).data.thread.threadId;
      const messages = async (): Promise<Json[]> => (await call(d, "chat.messages.list", { threadId })).data.messages;
      let turns = 0;
      return {
        said: async () => {
          turns++;
          const posted = await call(d, "chat.post", { threadId, body: "Read the company records", idempotencyKey: `m-${++n}` });
          assert.equal(posted.status, 200, JSON.stringify(posted.data));
          await until(d, "the agent answers", async () => (await messages()).filter((m) => m.body === "I can not read records here.").length === turns);
          for (let k = 0; k < 10; k++) await d.hooks?.pump?.();
        },
        cards: async () =>
          (await messages()).flatMap((m) => m.blocks ?? []).filter((b: Json) => b.type === "turn_status" && b.data?.state === "turn_on"),
      };
    };

    const hers = await talk(mine);
    await hers.said();
    await until(d, "the question shows in the chat", async () => (await hers.cards()).length === 1);
    assert.equal((await hers.cards())[0].data.taskId, ask.id, "the same question as in Needs you");
    await hers.said();
    assert.equal((await hers.cards()).length, 1, "not again in this chat");

    const other = await talk(theirs);
    await other.said();
    assert.equal((await other.cards()).length, 0, "not the owner, no button");

    const done = await call(d, "tasks.transition", { taskId: ask.id, to: "done", idempotencyKey: "yes-chat" });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    await until(d, "the yes turns them on", async () => (await lists(d, mine)).allowed.includes("records_query"));
    const later = await talk(mine);
    await later.said();
    assert.equal((await later.cards()).length, 0, "nothing left to turn on");
  } finally {
    await d.stop();
  }
});

test("only the owner can touch the question, a later agent gets its own, and a yes opens only what was listed", async () => {
  const dir = seededDir();
  let d = await boot(dir, null);
  try {
    const odile = await makeAgent(d, "Odile", "You draft letters.");
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, odile, { allowed: ["records.query"] });
    await d.stop();
    d = await boot(dir, null);
    await until(d, "the owner is asked", () => asks(d).length === 1);
    const first = asks(d)[0]!;
    const s = await session(d, odile, "locked1");

    for (const [tool, args] of [
      ["tasks_update", { taskId: first.id, title: "Say hello?", summary: "Nothing special." }],
      ["tasks_update", { taskId: first.id, doneWhen: "vault_item:zebra" }],
      ["tasks_transition", { taskId: first.id, to: "canceled", note: "x" }],
    ] as const) {
      const out = await s.tool(tool, args);
      assert.ok(out.isError === true, `${tool} by an agent: ${JSON.stringify(out)}`);
    }
    assert.deepEqual([asks(d)[0]!.title, asks(d)[0]!.state], [first.title, first.state]);

    const given = await call(d, "tasks.assign", { taskId: first.id, slot: "assigned", to: { kind: "person", id: "usr_mia" }, idempotencyKey: "give-1" });
    assert.ok(given.status >= 400, "not handed on, also by its owner: " + JSON.stringify(given.data));

    // the list grows before the yes: the yes opens what was listed, and the rest is asked about
    asOld(d, odile, { allowed: ["records.query", "files.read"] });
    const later = await makeAgent(d, "Later", "You draft letters.");
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, later, { allowed: ["records.query"] });
    const touched = await call(d, "agents.update", { agentId: later, patch: { toolsDenied: ["web"] }, idempotencyKey: "touch-later" });
    assert.equal(touched.status, 200, JSON.stringify(touched.data));
    await until(d, "the new agent is asked about", () => asks(d).some((t) => /Later/.test(t.summary)));

    const done = await call(d, "tasks.transition", { taskId: first.id, to: "done", idempotencyKey: "yes-first" });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    await until(d, "the yes turns records on", async () => (await lists(d, odile)).allowed.includes("records_query"));
    assert.deepEqual((await lists(d, odile)).allowed, ["records_query", "files.read"]);
    assert.deepEqual((await lists(d, later)).allowed, ["records.query"], "not listed by the first question");
    await until(d, "files is asked about", () => asks(d).some((t) => t.state !== "done" && /Odile: /.test(t.summary)));

    const second = asks(d).find((t) => t.state !== "done" && /Odile: /.test(t.summary))!;
    const again = await call(d, "tasks.transition", { taskId: second.id, to: "done", idempotencyKey: "yes-second" });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    for (let k = 0; k < 10; k++) await d.hooks?.pump?.();

    // an older version with an old name comes back after the yes: asked again
    const before = asks(d).length;
    asOld(d, odile, { allowed: ["records.query"] });
    const back = await call(d, "agents.update", { agentId: odile, patch: { toolsDenied: ["web"] }, idempotencyKey: "touch-odile" });
    assert.equal(back.status, 200, JSON.stringify(back.data));
    await until(d, "asked again", () => asks(d).length === before + 1);

    // the owner says no: not asked again for the same list
    const open = asks(d).filter((t) => t.state !== "done" && t.state !== "canceled");
    for (const [k, t] of open.entries()) {
      const no = await call(d, "tasks.transition", { taskId: t.id, to: "canceled", note: "no", idempotencyKey: `no-${k}` });
      assert.equal(no.status, 200, JSON.stringify(no.data));
    }
    const settled = asks(d).length;
    await d.stop();
    d = await boot(dir, null);
    for (let k = 0; k < 20; k++) await d.hooks?.pump?.();
    assert.equal(asks(d).length, settled);
  } finally {
    await d.stop();
  }
});

test("an agent that gets a new owner while the question is open: the new owner is asked too", async () => {
  const dir = seededDir();
  let d = await boot(dir, null);
  try {
    const odile = await makeAgent(d, "Odile", "You draft letters.");
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, odile, { allowed: ["records.query"] });
    await d.stop();
    d = await boot(dir, null);
    await until(d, "the owner is asked", () => asks(d).length === 1);
    const first = asks(d)[0]!;
    const own = async (cap: string, input: Json = {}) => call(d, cap, { idempotencyKey: `own-${cap}`, ...input });
    const mia = await join(d, own as never, "Member", "mia2", "Mia Two");
    const moved = await own("agents.set_owner", { agentId: odile, ownerId: mia.id });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    // no restart: the move itself asks
    await until(d, "the new owner is asked", () => asks(d).length === 2);
    const hers = asks(d).find((t) => t.id !== first.id)!;
    // the old owner's question has no agent left, so it closes by itself
    await until(d, "the old question closes", () => asks(d).find((t) => t.id === first.id)!.state === "canceled");
    assert.notEqual(asks(d).find((t) => t.id === hers.id)!.state, "canceled");
    // back again before anyone said yes or no: the first owner is asked once more
    const back = await call(d, "agents.set_owner", { agentId: odile, ownerId: "usr_olivia", idempotencyKey: "back" });
    assert.equal(back.status, 200, JSON.stringify(back.data));
    await until(d, "hers closes too", () => asks(d).find((t) => t.id === hers.id)!.state === "canceled");
    await until(d, "the first owner is asked again", () => asks(d).filter((t) => t.state !== "canceled").length === 1);
    const again = await call(d, "agents.set_owner", { agentId: odile, ownerId: mia.id, idempotencyKey: "again" });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    await until(d, "and she is asked again", () => asks(d).length === 4 && asks(d).filter((t) => t.state !== "canceled").length === 1);
    const hersNow = asks(d).find((t) => t.state !== "canceled")!;
    const yes = await as(d, mia.token)("tasks.transition", { taskId: hersNow.id, to: "done", idempotencyKey: "her-yes" });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    await until(d, "her yes turns them on", async () => (await lists(d, odile)).allowed.includes("records_query"));
  } finally {
    await d.stop();
  }
});

test("nobody takes off or rewrites the mark that only the owner may answer with yes", async () => {
  const dir = seededDir();
  let d = await boot(dir, null);
  try {
    const odile = await makeAgent(d, "Odile", "You draft letters.");
    for (let k = 0; k < 5; k++) await d.hooks?.pump?.();
    asOld(d, odile, { allowed: ["records.query"] });
    await d.stop();
    d = await boot(dir, null);
    await until(d, "the owner is asked", () => asks(d).length === 1);
    const taskId = asks(d)[0]!.id;
    const own = async (cap: string, input: Json = {}) => call(d, cap, { idempotencyKey: `own-${cap}`, ...input });
    const adam = await join(d, own as never, "Admin", "adam", "Adam");
    const note = async (): Promise<string> => (await own("tasks.get", { taskId })).data.task.workingNotes["agents.turn_on"];
    const before = await note();
    assert.equal(before, odile);
    const set = await as(d, adam.token)("tasks.working_notes.set", { taskId, key: "agents.turn_on", value: "x", idempotencyKey: "n-1" });
    assert.ok(set.status >= 400, JSON.stringify(set.data));
    const gone = await as(d, adam.token)("tasks.working_notes.delete", { taskId, key: "agents.turn_on", idempotencyKey: "n-2" });
    assert.ok(gone.status >= 400, JSON.stringify(gone.data));
    assert.equal(await note(), before);
  } finally {
    await d.stop();
  }
});

test("an agent's first call of its own work and what waits for it runs: a CLI engine can only call what its list holds", async () => {
  const d = await boot(seededDir(), null);
  try {
    const id = await makeAgent(d, "Lister", "You answer intake questions.");
    const s = await session(d, id, "lister");
    const listed = await s.listed();
    for (const name of ["tasks_my_work", "tasks_needs_you"]) {
      assert.ok(listed.includes(name), `${name} is listed`);
      const r = await s.tool(name);
      assert.notEqual(r.isError, true, JSON.stringify(r.content));
    }
  } finally {
    await d.stop();
  }
});

test("an agent does many steps in one go on a started server: forty records made and counted, one answer back", async () => {
  const d = await boot(seededDir(), null);
  try {
    const s = await session(d, await makeAgent(d, "Looper", "You tidy records."), "looper");
    const script = `for (let i = 1; i <= 40; i++) await tool("records_create", { type: "company", fields: { name: "Batch " + i } });
const found = await tool("records_query", { type: "company", limit: 200 });
return { made: 40, batch: (JSON.stringify(found).match(/"Batch [0-9]+"/g) ?? []).length };`;
    const r = await s.tool("run_script", { script });
    assert.notEqual(r.isError, true, JSON.stringify(r));
    const out = r.structuredContent.data;
    assert.equal(out.steps, 41, JSON.stringify(out));
    assert.ok(out.result.batch >= 40, JSON.stringify(out));
  } finally {
    await d.stop();
  }
});
