// Which goals the one-time look finds: those in a folder that is not theirs alone. A goal alone in the folder it made is left out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FILE = "modules/goals/migrations/0013_shared_folder_found.sql";

test("the one-time look finds goals that share a folder or took one made by hand, and says which goal made it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-shared-folder-"));
  const db = openDb(path.join(dir, "modules.db"));
  try {
    const ran = migrate(db, ROOT, () => 1).filter((r) => r.module === "goals").map((r) => r.file);
    assert.ok(ran.includes("0013_shared_folder_found.sql"));
    const folder = (id: string, at: number): unknown =>
      db.run("INSERT INTO files_folder (id, name, path, scope, owner, created_at, updated_at) VALUES (?, ?, ?, 'own', 'usr_a', ?, ?)", id, id, `/${id}`, at, at);
    const goal = (id: string, folderId: string, at: number, noted: number): void => {
      db.run("INSERT INTO goals_goal (id, title, finish, deadline, owner, lead_agent, rhythm, status, folder_id, created_by, created_at, updated_at) VALUES (?, ?, '{}', 1, 'usr_a', 'agt_a', '{}', 'active', ?, 'usr_a', ?, ?)", id, id, folderId, at, at);
      db.run("INSERT INTO goals_activity (seq, goal_id, at, kind, text, ref) VALUES ((SELECT COUNT(*) + 1 FROM goals_activity), ?, ?, 'folder', 'x', ?)", id, noted, folderId);
    };
    folder("fld_alone", 1000);
    goal("gol_alone", "fld_alone", 900, 1001);
    folder("fld_two", 1000);
    goal("gol_maker", "fld_two", 900, 1001);
    goal("gol_taker", "fld_two", 950, 5000);
    folder("fld_hand", 1000);
    goal("gol_hand", "fld_hand", 2000, 2001);
    const sql = fs.readFileSync(path.join(ROOT, FILE), "utf8").split("\n").filter((l) => !l.startsWith("--")).join("\n");
    db.exec(sql);
    db.exec(sql);
    assert.deepEqual(
      (db.all("SELECT goal_id, folder_id, took FROM goals_folder_move ORDER BY goal_id") as Array<Record<string, unknown>>).map((r) => [r["goal_id"], r["folder_id"], r["took"]]),
      [["gol_hand", "fld_hand", 1], ["gol_maker", "fld_two", 0], ["gol_taker", "fld_two", 1]],
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
