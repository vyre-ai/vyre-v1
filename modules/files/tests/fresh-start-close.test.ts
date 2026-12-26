// A fresh start closes the agents' folders at the press. Nothing may be saved in one after that, so nobody can bring it back either, and a file somebody just saved is never closed in. Real SQLite.
// @reads /generated/modules/files/schema.sql
// @reads /modules/files/migrations/0001_files_tree.sql
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ProjectionHost } from "../../../kernel/src/store/projection.ts";
import { open } from "../fixtures/lists-world.ts";
import { handlers, hostCalls } from "../impl.ts";

type Fn = (ctx: unknown, i: unknown) => Promise<{ left: number }>;
const close = hostCalls["files.fresh_start_close"] as unknown as Fn;
const call = (name: string, ctx: unknown, i: unknown) => (handlers as unknown as Record<string, Fn>)[name]!(ctx, i);
const AGENTS = { agents: [{ agentId: "agt_desk", ownerId: "usr_a", ownerName: "Bea", folderId: "fld_desk" }] };

async function world() {
  const host = ProjectionHost.open({ path: ":memory:", space: "spc_t", projections: [] });
  for (const f of ["../../../generated/modules/files/schema.sql", "../migrations/0001_files_tree.sql"])
    for (const st of readFileSync(new URL(f, import.meta.url), "utf8").split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n").split(";"))
      if (st.trim()) host.tx.run(st);
  const db = {
    all: (sql: string, ...a: unknown[]) => host.tx.all(sql, ...a) as Record<string, unknown>[],
    run: (sql: string, ...a: unknown[]) => ({ changes: Number(host.tx.run(sql, ...a).changes) }),
  };
  const ctx = { ...open().ctx, db };
  await call("files.trash.list", ctx, {}); // makes the first folders
  const folder = (id: string, parent: string | null, key: string | null) =>
    db.run(
      "INSERT INTO files_folder (id, parent_id, name, path, scope, owner, system_key, created_at, updated_at) VALUES (?, ?, ?, ?, 'space', 'usr_a', ?, 1, 1)",
      id, parent, id, id, key,
    );
  folder("fld_desk", null, "agent:agt_desk");
  folder("fld_inner", "fld_desk", null);
  return { ctx, db, closed: () => db.all("SELECT id FROM files_folder WHERE deleted_at IS NOT NULL ORDER BY id").map((r) => r["id"]) };
}
const refused = (p: Promise<unknown>) =>
  assert.rejects(p, (e) => /goes with its agent|parent folder is in Trash/.test(JSON.stringify((e as { error?: unknown }).error)));

test("a closed folder can not be brought back, nor one below it", async () => {
  const w = await world();
  assert.deepEqual(await close(w.ctx, AGENTS), { left: 0 });
  assert.deepEqual(w.closed(), ["fld_desk", "fld_inner"]);
  await refused(call("files.folder.restore", w.ctx, { folderId: "fld_desk" }));
  await refused(call("files.folder.restore", w.ctx, { folderId: "fld_inner" }));
  assert.deepEqual(w.closed(), ["fld_desk", "fld_inner"]);
});

test("nor one that lay in Trash before the press; without a fresh start it comes back as always", async () => {
  const w = await world();
  await call("files.folder.delete", w.ctx, { folderId: "fld_desk" });
  await call("files.folder.restore", w.ctx, { folderId: "fld_desk" });
  assert.deepEqual(w.closed(), []);
  await call("files.folder.delete", w.ctx, { folderId: "fld_desk" });
  await close(w.ctx, AGENTS);
  await refused(call("files.folder.restore", w.ctx, { folderId: "fld_desk" }));
  assert.deepEqual(w.closed(), ["fld_desk", "fld_inner"]);
});

test("is something kept in one of them, nothing is closed", async () => {
  const w = await world();
  w.db.run("INSERT INTO files_file (id, folder_id, name, owner, created_at, version) VALUES ('fil_late', 'fld_inner', 'late.md', 'usr_a', 1, 1)");
  assert.deepEqual(await close(w.ctx, AGENTS), { left: 1 });
  assert.deepEqual(w.closed(), []);
});
