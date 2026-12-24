// The thread columns of 2.0 (project, reach, done by whom and how, folded into) and chat_message.movedFrom are a numbered migration of the chat module: the host's run adds them once, after the earlier files, and an old read of a thread returns the same fields as before.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";
import { threadOf } from "../projections.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function names(db: ReturnType<typeof openDb>, table: string): string[] {
  return (db.all(`PRAGMA table_info(${table})`) as Array<{ name: string }>).map((c) => c.name);
}

test("the host's migration run adds the project columns from 0012, in order, once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-projthread-"));
  const db = openDb(path.join(dir, "modules.db"));
  const ran = migrate(db, ROOT, () => 1)
    .filter((r) => r.module === "chat")
    .map((r) => r.file);
  assert.ok(ran.includes("0012_project_thread.sql"), "the numbered file ran");
  assert.deepEqual(ran, [...ran].sort(), "in order");
  assert.ok(ran.indexOf("0012_project_thread.sql") > ran.indexOf("0011_asked_by.sql"));
  assert.deepEqual(
    migrate(db, ROOT, () => 2).filter((r) => r.module === "chat"),
    [],
    "and does not run twice",
  );
  for (const c of ["projectId", "reach", "closedBy", "closedHow", "foldedInto"])
    assert.ok(names(db, "chat_thread").includes(c), c);
  assert.ok(names(db, "chat_message").includes("movedFrom"));
  const idx = (db.all("PRAGMA index_list(chat_thread)") as Array<{ name: string }>).map((i) => i.name);
  assert.ok(idx.includes("chat_thread__project") && idx.includes("chat_thread__folded"));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("an old thread row reads as before: no project, reach is the project, nothing folded", () => {
  const t = threadOf({ id: "thr_a", kind: "chat", listed: 1, modePlan: 0, createdAt: 5 });
  assert.equal(t.projectId, undefined);
  assert.equal(t.reach, "project");
  assert.equal(t.closedHow, undefined);
  assert.equal(t.foldedInto, undefined);
  const p = threadOf({ id: "thr_b", kind: "chat", listed: 1, modePlan: 0, createdAt: 5, projectId: "prj_x", reach: "people", closedHow: "work_done", closedBy: "agt_a" });
  assert.deepEqual([p.projectId, p.reach, p.closedHow, p.closedBy], ["prj_x", "people", "work_done", "agt_a"]);
});
