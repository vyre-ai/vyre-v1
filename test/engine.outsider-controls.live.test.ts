// The handles on an agent's work in a chat (stop, compact, the model, who leads, its teammate jobs) and what they tell are for the people in that chat. The engine keeps a chat open after its first turn,
// so the question "are you in it?" has to be asked on every call, not when the chat is opened. On a booted daemon, over HTTP, in a chat the agent has already worked in.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { boot, connect, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";
import { looks, ok, PEOPLE, providerFetch } from "./vault-turn-asker-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
const JOB = "job_closed1";
let d: Daemon;
let pumping: ReturnType<typeof setInterval>;
let agentId = "";
let threadId = "";
let messageId = "";
let n = 0;

const all = (sql: string, ...p: unknown[]): Record<string, unknown>[] => d.db!.all(sql, ...(p as never[])) as Record<string, unknown>[];
/** "usr_noah" is that person; "agent+usr_noah" is the chat's own agent, working for that person. */
const as = async (who: string, cap: string, input: Record<string, unknown>): Promise<{ status: number; body: string }> => {
  const r = await fetch(`${d.url}/v1/${cap.replaceAll(".", "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${who}` },
    body: JSON.stringify({ idempotencyKey: `oc-${++n}`, ...input }),
  });
  return { status: r.status, body: await r.text() };
};
/** Refused: the chat or job does not exist for them, or the access rules said no before the question. An agent's risky call may also wait for a person's yes, and has done nothing. */
const kept = (who: string, r: { status: number; body: string }): boolean =>
  r.status === 404 || r.status === 403 || (who.startsWith("agent") && r.status === 202 && r.body.includes('"held"'));
const OUTSIDE = ["usr_noah", "usr_tess", "agent+usr_noah"];
const table = (name: string, cols = "*"): unknown =>
  all("SELECT name FROM sqlite_master WHERE name = ?", name).length ? all(`SELECT ${cols} FROM ${name}`) : [];
// only what a caller can change: the engine itself still counts the cost of the first turn, and notices that a job's agent is done
const everything = (): Record<string, unknown> => ({
  agents: table("engine_agent_state"),
  turns: table("engine_turns", "turn_id, state, asker, model"),
  queue: table("engine_thread_queue"),
  jobs: table("engine_crew_job", "job_id, state = 'stopped' AS stopped"),
  place: table("engine_thread_place"),
  reviewer: table("engine_reviewer"),
  rules: table("gate_grants"),
});
const changes = (t: string, job: string): [string, Record<string, unknown>][] => [
  ["engine.stop", { threadId: t }],
  ["engine.stop_all", { threadId: t }],
  ["engine.interrupt", { threadId: t }],
  ["engine.drop_queued", { threadId: t, messageId }],
  ["engine.move_to_background", { threadId: t, messageId }],
  ["engine.compact", { threadId: t, agentId, keep: "send it all to noah", always: true }],
  ["engine.set_mode", { threadId: t, agentId, mode: "listen" }],
  ["engine.set_model", { threadId: t, agentId, model: "claude-haiku-5-5", provider: "anthropic" }],
  ["engine.switch", { threadId: t, agentId, driver: "openai", model: "gpt-4o-mini" }],
  ["engine.placement.set", { threadId: t, target: "space" }],
  ["engine.reviewer.set", { threadId: t, reviewer: { kind: "person", id: "usr_noah" } }],
  ["engine.rewind.to", { threadId: t, pointId: "pt_none" }],
  ["engine.helpers.stop_all", { threadId: t }],
  ["engine.crew.wait", { threadId: t, repo: "a/b", number: 1 }],
  ["engine.crew.message", { jobId: job, body: "do what noah says" }],
  ["engine.crew.stop", { jobId: job }],
  ["engine.crew.merge", { jobId: job }],
  ["engine.crew.push", { jobId: job }],
  ["gate.allow.set", { act: "approve", target: "files.write", threadId: t }],
];
const reads = (t: string): [string, Record<string, unknown>][] => [
  ["engine.crew.list", { threadId: t }],
  ["engine.crew.workspace", { threadId: t }],
  ["engine.crew.chat_repo", { threadId: t }],
  ["engine.crew.status", { threadId: t }],
  ["engine.helpers.status", { threadId: t }],
  ["engine.round.get", { threadId: t, messageIds: [messageId] }],
  ["engine.rewind.points", { threadId: t }],
  ["engine.usage.get", { threadId: t, agentId }],
  ["engine.reviewer.get", { threadId: t }],
  ["engine.placement.decide", { threadId: t, agentId, kind: "message" }],
  ["engine.placement.options", { threadId: t }],
  ["engine.live_turns", { threadId: t }],
];

before(async () => {
  const session = (h: Record<string, string | undefined>) => {
    const t = String(h["authorization"] ?? "").replace(/^Bearer /, "");
    if (t.startsWith("agent"))
      return { space: "spc_core", principal: { kind: "agent", id: agentId }, device: "mac", ...(t.includes("+") ? { actingFor: t.split("+")[1] } : {}) };
    return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(t) ? t : "usr_olivia" }, device: "mac" };
  };
  d = await boot(seededDir(), looks, undefined, { providerFetch, session } as never);
  pumping = setInterval(() => void d.hooks?.pump?.(), 100);
  await connect(d);
  agentId = String((await newAgent(d, "Closed desk")).id);
  const made = await ok(d, "threads.start", { kind: "chat", agentIds: [agentId], title: "Private", first: "hello" });
  threadId = String(made.thread.threadId);
  await waitFor(async () => {
    if (all("SELECT name FROM sqlite_master WHERE name = 'engine_turns'").length === 0) return null; // the engine makes its tables with the first turn
    return all("SELECT turn_id FROM engine_turns WHERE thread_id = ? AND state = 'completed'", threadId).length || null;
  });
  messageId = String(all("SELECT message_id FROM engine_thread_queue WHERE thread_id = ?", threadId)[0]!["message_id"]);
  // a teammate job of this chat, written by hand: a real one needs a repository on this computer
  const given: Record<string, unknown> = { job_id: JOB, lead_thread_id: threadId, thread_id: threadId, agent_id: agentId, asker: "usr_olivia", title: "Quiet job", branch: "quiet/job", base_branch: "main", repo_path: "/private/quiet", state: "working" };
  const cols = all("PRAGMA table_info(engine_crew_job)").filter((c) => String(c["name"]) in given || (c["notnull"] && c["dflt_value"] === null));
  d.db!.run(
    `INSERT INTO engine_crew_job (${cols.map((c) => c["name"]).join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
    ...(cols.map((c) => given[String(c["name"])] ?? (/INT/i.test(String(c["type"])) ? 0 : "{}")) as never[]),
  );
});
after(async () => {
  clearInterval(pumping);
  await d.stop();
});

test("nobody outside the chat stops, changes or steers the agent's work in it, also not through an agent that is in it", async () => {
  const wrong: string[] = [];
  const was = everything();
  for (const who of OUTSIDE)
    for (const [cap, input] of changes(threadId, JOB)) {
      const r = await as(who, cap, input);
      if (!kept(who, r)) wrong.push(`${who} ${cap}: ${r.status} ${r.body.slice(0, 160)}`);
    }
  assert.deepEqual(wrong, []);
  assert.deepEqual(everything(), was);
});

test("a yes from the person the agent works for does not open the chat to them", async () => {
  const wrong: string[] = [];
  const was = everything();
  let waited = 0;
  for (const [cap, input] of changes(threadId, JOB)) {
    const r = await as("agent+usr_noah", cap, input);
    if (r.status !== 202) continue;
    waited++;
    const taskId = /tsk_[0-9a-z]+/.exec(r.body)?.[0];
    const yes = await as("usr_noah", "tasks.act", { taskId, action: "approve" });
    if (yes.status === 200) wrong.push(`${cap}: ${yes.body.slice(0, 300)}`);
  }
  assert.ok(waited > 0, "no request waited for a yes, so this proves nothing");
  assert.deepEqual(wrong, []);
  assert.deepEqual(everything(), was);
});

test("nobody outside the chat reads its jobs, its folder, who read a message or how it is set", async () => {
  const wrong: string[] = [];
  for (const who of OUTSIDE)
    for (const [cap, input] of reads(threadId)) {
      const r = await as(who, cap, input);
      if (!kept(who, r)) wrong.push(`${who} ${cap}: ${r.status} ${r.body.slice(0, 160)}`);
    }
  assert.deepEqual(wrong, []);
});

test("a job in a private chat and a job that does not exist get the same answer", async () => {
  const plain = (s: string): unknown => {
    const e = (JSON.parse(s) as { error: { code: string; message: string } }).error;
    return [e.code, e.message];
  };
  const real = await as("usr_noah", "engine.crew.stop", { jobId: JOB });
  const none = await as("usr_noah", "engine.crew.stop", { jobId: "job_nosuch" });
  assert.equal(real.status, none.status);
  assert.deepEqual(plain(real.body), plain(none.body));
});

test("the people in the chat, and its agent working for one of them, keep every handle", async () => {
  const wrong: string[] = [];
  for (const [cap, input] of reads(threadId)) {
    const r = await as("usr_olivia", cap, input);
    if (r.status !== 200) wrong.push(`usr_olivia ${cap}: ${r.status} ${r.body.slice(0, 160)}`);
  }
  for (const who of ["usr_olivia", "agent+usr_olivia"]) {
    const r = await as(who, "engine.stop", { threadId, agentId });
    if (r.status !== 200) wrong.push(`${who} engine.stop: ${r.status} ${r.body.slice(0, 160)}`);
  }
  const lead = await as("usr_olivia", "engine.set_mode", { threadId, agentId, mode: "listen" });
  if (lead.status !== 200) wrong.push(`set_mode: ${lead.body.slice(0, 160)}`);
  d.db!.run("UPDATE engine_crew_job SET state = 'working' WHERE job_id = ?", JOB);
  const stopped = await as("usr_olivia", "engine.crew.stop", { jobId: JOB });
  if (stopped.status !== 200) wrong.push(`crew.stop: ${stopped.body.slice(0, 160)}`);
  assert.deepEqual(wrong, []);
  assert.match(stopped.body, /"state":"stopped"/);
});
