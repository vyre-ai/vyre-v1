// A server that starts on data from an earlier version takes a job's words off the teammate made for it, without anybody asking.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { MATE_ROLE } from "../modules/engine/handlers/crew.ts";
import { boot, call, seededDir, waitFor } from "./memory-live-kit.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const BRIEF = "SECRETJOB count the invoices and list them";

async function ok(d: Daemon, cap: string, input: Record<string, unknown>) {
  const r = await call(d, cap, input);
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
}

test("after a start an old teammate no longer says the job's words", { timeout: 100_000 }, async () => {
  const dir = seededDir();
  let d = await boot(dir);
  let agentId: string;
  let threadId: string;
  let asker: string;
  let file: string;
  try {
    agentId = (await ok(d, "agents.create", { name: "Mate", role: BRIEF, idempotencyKey: "omr-agent" })).agent.agentId;
    threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: "omr-chat" })).thread.threadId;
    const posted = await ok(d, "chat.post", { threadId, body: BRIEF, mentions: [], idempotencyKey: "omr-post" });
    asker = posted.message.author.id;
    await ok(d, "engine.crew.list", { threadId });
    file = d.paths.modules;
  } finally {
    await d.stop();
  }
  const db = new DatabaseSync(file);
  db.prepare(
    "INSERT INTO engine_crew_job (job_id, thread_id, lead_thread_id, project_id, agent_id, asker, title, branch, base_branch, repo_path, state, started_at) VALUES ('crw_old', ?, ?, '', ?, ?, 't', 'b', 'main', '/r', 'done', ?)",
  ).run(threadId, threadId, agentId, asker, Date.now());
  db.close();

  d = await boot(dir);
  try {
    const role = await waitFor(async () => {
      const now = (await ok(d, "agents.get", { agentId })).agent.role as string;
      return now === BRIEF ? null : now;
    }, 30_000);
    assert.equal(role, MATE_ROLE);
  } finally {
    await d.stop();
  }
});
