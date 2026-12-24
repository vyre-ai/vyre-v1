// The session re-key (DESIGN-threads-data B.5): (thread, agent, person, driver) becomes (thread, agent, driver); the newest session of each survives; running it again changes nothing; and the
// engine's own functions work on the new key.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openRaw, harness } from "../fixtures/harness.ts";
import { resumeId, saveResumeId } from "../cli-sessions.ts";

const SQL = readFileSync(new URL("../migrations/0025_session_rekey.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const OLD =
  "CREATE TABLE engine_cli_sessions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, person, driver))";

function seeded() {
  const db = openRaw();
  db.run(OLD);
  const put = (t: string, a: string, p: string, d: string, s: string, at: number) =>
    db.run("INSERT INTO engine_cli_sessions (thread_id, agent_id, person, driver, session_id, at) VALUES (?, ?, ?, ?, ?, ?)", t, a, p, d, s, at);
  put("thr_a", "agt_x", "usr_1", "claude_code", "old", 10);
  put("thr_a", "agt_x", "usr_2", "claude_code", "newest", 30);
  put("thr_a", "agt_x", "usr_3", "claude_code", "middle", 20);
  put("thr_a", "agt_x", "usr_1", "codex", "other-driver", 5);
  put("thr_a", "agt_y", "usr_1", "claude_code", "other-agent", 5);
  put("thr_b", "agt_x", "usr_1", "claude_code", "other-thread", 5);
  put("thr_c", "agt_x", "usr_1", "claude_code", "tie-first", 40);
  put("thr_c", "agt_x", "usr_2", "claude_code", "tie-last", 40);
  return db;
}
const run = (db: ReturnType<typeof openRaw>): void => {
  for (const s of SQL) db.run(s);
};
const rows = (db: ReturnType<typeof openRaw>) =>
  db.all("SELECT thread_id, agent_id, driver, session_id FROM engine_cli_sessions ORDER BY thread_id, agent_id, driver") as Array<Record<string, string>>;

test("one session per thread, agent and driver: the newest wins, a tie goes to the one written last, the rest are dropped", () => {
  const db = seeded();
  run(db);
  assert.deepEqual(
    rows(db).map((r) => [r["thread_id"], r["agent_id"], r["driver"], r["session_id"]]),
    [
      ["thr_a", "agt_x", "claude_code", "newest"],
      ["thr_a", "agt_x", "codex", "other-driver"],
      ["thr_a", "agt_y", "claude_code", "other-agent"],
      ["thr_b", "agt_x", "claude_code", "other-thread"],
      ["thr_c", "agt_x", "claude_code", "tie-last"],
    ],
  );
});

test("the person is out of the key, running it again changes nothing, and with no table at all it makes an empty one", () => {
  const db = seeded();
  run(db);
  const cols = db.all("PRAGMA table_info(engine_cli_sessions)") as Array<{ name: string; pk: number }>;
  assert.equal(cols.find((c) => c.name === "person")?.pk, 0, "the column stays for 1.0, outside the key");
  assert.deepEqual(cols.filter((c) => c.pk > 0).map((c) => c.name).sort(), ["agent_id", "driver", "thread_id"]);
  const once = rows(db);
  run(db);
  assert.deepEqual(rows(db), once);
  const none = openRaw();
  run(none);
  assert.deepEqual(rows(none), []);
});

test("the engine's own functions use the new key: two people in one chat share one session, and forgetting it forgets it for both", () => {
  const h = harness();
  saveResumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }, "sess_1", 1);
  // another person's turn in the same chat finds the same session
  assert.equal(resumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }), "sess_1");
  saveResumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }, "sess_2", 2);
  assert.equal(resumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }), "sess_2", "one row for the key: the newer replaces it");
  saveResumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }, null, 3);
  assert.equal(resumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "claude_code" }), null);
});

test("1.0 can use the table after an update is taken back: its own read, write and forget work, and 2.0 goes on from what it left", () => {
  const h = harness();
  saveResumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "codex" }, "from-2.0", 1);
  // the statements of 1.0.1, modules/engine/cli-sessions.ts, word for word
  const read = "SELECT session_id FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND person = ? AND driver = ?";
  assert.deepEqual(h.db.all(read, "thr_1", "agt_a", "usr_1", "codex"), [], "a session of 2.0 belongs to nobody in 1.0, which starts a new one from the chat");
  const write = "INSERT OR REPLACE INTO engine_cli_sessions (thread_id, agent_id, person, driver, session_id, at) VALUES (?, ?, ?, ?, ?, ?)";
  h.db.run(write, "thr_1", "agt_a", "usr_1", "codex", "from-1.0", 2);
  assert.deepEqual((h.db.all(read, "thr_1", "agt_a", "usr_1", "codex") as Array<{ session_id: string }>).map((r) => r.session_id), ["from-1.0"]);
  assert.equal(resumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "codex" }), "from-1.0", "2.0 again");
  h.db.run("DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND person = ? AND driver = ?", "thr_1", "agt_a", "usr_1", "codex");
  assert.equal(resumeId(h.db, { threadId: "thr_1", agentId: "agt_a", driver: "codex" }), null);
});
