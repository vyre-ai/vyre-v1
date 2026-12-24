// The session re-key (DESIGN-threads-data B.5), ready for the engine lane: (thread, agent, person, driver) becomes (thread, agent, driver), the newest session of each survives, and running it again changes nothing.
// The migration file waits in modules/chat/ready until the engine-entry slice lands; this test runs it against the table as the engine creates it today.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openRaw } from "../fixtures/harness.ts";

const SQL = readFileSync(new URL("../ready/0026_session_rekey.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

// the table as modules/engine/cli-sessions.ts creates it now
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
const run = (db: ReturnType<typeof openRaw>) => {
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

test("the person is out of the key: 1.0 still finds the column, and a second session for the same key is refused", () => {
  const db = seeded();
  run(db);
  const cols = db.all("PRAGMA table_info(engine_cli_sessions)") as Array<{ name: string; pk: number }>;
  assert.equal(cols.find((c) => c.name === "person")?.pk, 0, "the column stays for 1.0, outside the key");
  assert.deepEqual(cols.filter((c) => c.pk > 0).map((c) => c.name).sort(), ["agent_id", "driver", "thread_id"]);
  assert.throws(() => db.run("INSERT INTO engine_cli_sessions (thread_id, agent_id, driver, session_id, at) VALUES ('thr_b', 'agt_x', 'claude_code', 'dup', 1)"));
});

test("running it again changes nothing, and an empty table re-keys to an empty table", () => {
  const db = seeded();
  run(db);
  const once = rows(db);
  run(db);
  assert.deepEqual(rows(db), once);
  const empty = openRaw();
  empty.run(OLD);
  run(empty);
  assert.deepEqual(rows(empty), []);
});
