// The main chat a person has with an agent is remembered in a small table of its own, a numbered migration of the chat module: the host's run adds it once, after the earlier files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("the host's migration run adds the table from 0013, in order, once, and it holds one chat for a person and an agent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agentmain-"));
  const db = openDb(path.join(dir, "modules.db"));
  try {
    const chat = (at: number) => migrate(db, ROOT, () => at).filter((r) => r.module === "chat").map((r) => r.file);
    const ran = chat(1);
    assert.ok(ran.indexOf("0013_agent_main.sql") > ran.indexOf("0012_project_thread.sql"), ran.join());
    assert.deepEqual(chat(2), [], "and does not run twice");
    const add = (thread: string) => db.run('INSERT INTO chat_agent_main ("person", "agentId", "thread") VALUES (?, ?, ?)', "usr_a", "agt_a", thread);
    add("thr_1");
    assert.throws(() => add("thr_2"), /UNIQUE|PRIMARY/i);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
