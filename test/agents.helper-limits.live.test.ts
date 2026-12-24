// A helper an agent makes is never allowed more than its maker, asked each time the helper works (lead, 23 Dec 2026). On a running Vyre, with the helper's own session.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, makeAgent, ok, scriptedModel, seededDir } from "./support/eco-live.ts";
import { insertSession, sha256 } from "../modules/mcp/projections.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

type J = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const model = scriptedModel(async function* () {
  yield { type: "text", text: "Done." } as never;
});

/** An agent's own connection, as the engine opens one: its tool calls go through the whole pipeline. */
async function session(d: Daemon, agentId: string, key: string, threadId?: string) {
  const thread =
    threadId ?? ((await ok(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `${key}-chat` })).thread.threadId as string);
  const token = `vys_test_${key}`;
  insertSession(d.db as never, { sessionId: `ses_${key}`, kind: "driver", tokenHash: await sha256(token), principal: agentId, actingFor: "usr_olivia", threadId: thread, startedAt: Date.now(), expiresAt: Date.now() + 3_600_000, calls: 0 });
  let n = 0;
  const rpc = async (method: string, params: J): Promise<J> =>
    (await fetch(`${d.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) })).json();
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "engine", version: "1" } });
  const tool = async (name: string, args: J): Promise<J> => {
    const r = await rpc("tools/call", { name, arguments: args });
    return r.result ?? r;
  };
  return { threadId: thread, tool };
}

const refused = (r: J): boolean => r.isError === true || r.error !== undefined;
const agentIds = (d: Daemon): Set<string> => new Set((d.db.all("SELECT id FROM agents_agent") as J[]).map((x) => String(x.id)));

/** The agent starts a helper for a job, in a chat where it is not asked first. Answers the helper's id and the job's own thread. */
async function startHelper(d: Daemon, makerId: string, key: string, threadId?: string) {
  const s = await session(d, makerId, `${key}-maker`, threadId);
  await ok(d, "threads.set_mode", { threadId: s.threadId, mode: "never" });
  const have = agentIds(d);
  const args = { threadId: s.threadId, title: `Job ${key}`, brief: "List the companies in records.", idempotencyKey: `${key}-job` };
  let r = await s.tool("crew_start", args);
  if (refused(r) && /not_loaded/.test(JSON.stringify(r))) {
    await s.tool("tool_search", { query: "crew_start" });
    r = await s.tool("crew_start", args);
  }
  assert.equal(refused(r), false, JSON.stringify(r));
  const id = [...agentIds(d)].find((x) => !have.has(x));
  assert.ok(id, "a helper was made");
  const job = d.db.all("SELECT thread_id FROM engine_crew_job WHERE agent_id = ?", id)[0] as J;
  return { id: id!, threadId: String(job.thread_id) };
}

let n = 0;
/** May this agent read records, in this thread? Asked through its own connection. */
async function readsRecords(d: Daemon, agentId: string, threadId?: string): Promise<boolean> {
  const s = await session(d, agentId, `read${++n}`, threadId);
  return !refused(await s.tool("records_query", { type: "company", limit: 1 }));
}

const deny = (d: Daemon, agentId: string, toolsDenied: string[], key: string) =>
  ok(d, "agents.update", { agentId, patch: { toolsDenied }, idempotencyKey: key });

test("a helper is held to its maker: from the start, when tightened later, down the line, and with the maker in the Trash", { timeout: 300_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir, model);
  try {
    await connect(d);
    const maker = await makeAgent(d, "Maker");
    const helper = await startHelper(d, maker, "first");
    const second = await startHelper(d, helper.id, "second"); // a helper's own job chat starts none; in a chat of its own it can
    assert.equal(await readsRecords(d, helper.id, helper.threadId), true, "with nothing held back the helper reads records");
    assert.equal(await readsRecords(d, second.id, second.threadId), true, "so does a helper's helper");

    await deny(d, maker, ["records"], "tighten");
    assert.equal(await readsRecords(d, helper.id, helper.threadId), false, "the helper follows at once");
    assert.equal(await readsRecords(d, second.id, second.threadId), false, "so does its helper");
    assert.equal(await readsRecords(d, helper.id), false, "also when a person gives it other work, in another chat");
    assert.deepEqual((await ok(d, "agents.get", { agentId: second.id })).agent.toolsDenied, ["records"], "and its page says so");

    // the helper cannot lift it: its own list is not what counts
    await deny(d, helper.id, [], "lift");
    assert.equal(await readsRecords(d, helper.id, helper.threadId), false);

    await ok(d, "agents.delete", { agentId: maker });
    assert.equal(await readsRecords(d, helper.id, helper.threadId), false, "a maker in the Trash still holds its helper back");

    // a helper from before Vyre wrote makers down: its birth says who made it
    d.db.run("UPDATE agents_agent SET madeBy = NULL WHERE id IN (?, ?)", helper.id, second.id);
    d.db.run("DELETE FROM host_passes WHERE \"key\" = 'agent-makers'");
    await d.stop();
    d = await boot(dir, model);
    assert.equal(await readsRecords(d, second.id, second.threadId), false, "an older helper follows its maker too");

    // a person takes it over: from then on it has what that person sets
    const mine = (await ok(d, "agents.get", { agentId: helper.id })).agent;
    await ok(d, "agents.set_owner", { agentId: helper.id, ownerId: mine.ownerId });
    await deny(d, helper.id, [], "own");
    assert.equal(await readsRecords(d, helper.id, helper.threadId), true, "taken over by a person, it is that person's to set");
  } finally {
    await d.stop();
  }
});

test("a maker that may use only a few tools, and one a person made", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const narrow = await makeAgent(d, "Narrow");
    await ok(d, "agents.update", { agentId: narrow, patch: { toolsAllowed: ["crew_start"] }, idempotencyKey: "narrow" });
    const helper = await startHelper(d, narrow, "narrow");
    assert.equal(await readsRecords(d, helper.id, helper.threadId), false);

    // a person's own agent keeps its own settings, also when a limited agent hands it work
    const free = await makeAgent(d, "Free");
    assert.equal(await readsRecords(d, free), true);
    const r = await call(d, "agents.get", { agentId: free });
    assert.equal(r.data.agent.madeBy, undefined);
  } finally {
    await d.stop();
  }
});

test("however an agent makes an agent, it is held to its maker", { timeout: 300_000 }, async () => {
  const d = await boot(seededDir(), model);
  try {
    await connect(d);
    const maker = await makeAgent(d, "Narrow Two");
    await deny(d, maker, ["records"], "narrow-two");
    const project = (await ok(d, "projects.create", { type: "project", title: "Intake", idempotencyKey: "hm-prj" })) as J;
    const projectId = String(project.project?.projectId ?? project.project?.id ?? project.projectId);
    await ok(d, "projects.members.set", { projectId, principal: maker, role: "lead", idempotencyKey: "hm-member" });
    const chat = (await ok(d, "threads.start", { kind: "chat", agentIds: [maker], projectId, idempotencyKey: "hm-chat" })).thread.threadId as string;
    const s = await session(d, maker, "every-way", chat);
    // made directly, and as a teammate of a project (the other call a helper is made with)
    const ways: [string, J][] = [
      ["agents_create", { name: "Direct", role: "Helps.", idempotencyKey: "hm-direct" }],
      ["crew_start", { threadId: s.threadId, projectId, title: "Job", brief: "List companies.", idempotencyKey: "hm-mate" }],
    ];
    for (const [name, args] of ways) {
      const have = agentIds(d);
      // an agent may make one by itself only with a person's say: held in Auto, refused in Never ask
      await ok(d, "threads.set_mode", { threadId: s.threadId, mode: name === "agents_create" ? "auto" : "never" });
      let r = await s.tool(name, args);
      if (refused(r) && /not_loaded/.test(JSON.stringify(r))) {
        await s.tool("tool_search", { query: name });
        r = await s.tool(name, args);
      }
      // held for a person: their yes makes it, and it still is the agent's making
      for (const h of d.db.all("SELECT task_id FROM gate_holds WHERE state = 'held' AND thread_id = ?", s.threadId) as J[])
        await ok(d, "tasks.act", { taskId: h.task_id, action: "approve" });
      for (let i = 0; i < 20 && [...agentIds(d)].every((x) => have.has(x)); i++) await d.hooks?.pump?.();
      const made = [...agentIds(d)].find((x) => !have.has(x));
      assert.ok(made, `${name} made an agent: ${JSON.stringify(r).slice(0, 900)}`);
      assert.equal(await readsRecords(d, made!), false, `${name}: held to its maker`);
      assert.deepEqual((await ok(d, "agents.get", { agentId: made })).agent.toolsDenied, ["records"], name);
    }
  } finally {
    await d.stop();
  }
});
