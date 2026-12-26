// Tree, trash restore and AES-GCM blob integrity (spec 2.16, 2.4, 3.5).
// The migration is data: @reads keeps ci-select on this test instead of the whole suite.
// @reads /modules/files/migrations/0001_files_tree.sql
// @reads /generated/modules/files/schema.sql

import { boundedScope } from "../../../kernel/src/seal/scope.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aesUnwrap, aesWrap } from "../../../kernel/src/seal/box.ts";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import type { Ctx, Sealed } from "../../../packages/contracts/src/ctx.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import { seed } from "../fixtures/seed.ts";
import { configureFilesHost, handlers, putUploadedBytes } from "../impl.ts";
import { inline } from "../projections.ts";

type Row = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));

function memoryDb(): Ctx["db"] & { rows(table: string): Row[] } {
  const tables = new Map<string, Row[]>();
  const bag = (name: string): Row[] => {
    let rows = tables.get(name);
    if (!rows) {
      rows = [];
      tables.set(name, rows);
    }
    return rows;
  };
  const take = (args: unknown[], at: { i: number }): unknown => {
    if (at.i >= args.length) throw new Error("sql is missing a value");
    const value = args[at.i];
    at.i += 1;
    return value;
  };
  const compile = (where: string | undefined, args: unknown[], at: { i: number }): ((row: Row) => boolean) => {
    if (!where) return () => true;
    const preds: ((row: Row) => boolean)[] = [];
    for (const part of where.split(" AND ")) {
      const isNull = /^(\w+) IS NULL$/.exec(part);
      if (isNull) {
        const col = isNull[1];
        if (col === undefined) throw new Error(`bad predicate ${part}`);
        preds.push((row) => row[col] === null || row[col] === undefined);
        continue;
      }
      const eq = /^(\w+) = \?$/.exec(part);
      if (!eq) throw new Error(`bad predicate ${part}`);
      const col = eq[1];
      if (col === undefined) throw new Error(`bad predicate ${part}`);
      const val = take(args, at);
      preds.push((row) => {
        const cur = row[col];
        if (cur === null || cur === undefined) return false;
        return cur === val;
      });
    }
    return (row) => preds.every((pred) => pred(row));
  };
  const all = (sql: string, ...args: unknown[]): unknown[] => {
    const text = sql.replace(/\s+/g, " ").trim();
    const sel = /^SELECT \* FROM (\w+)(?: WHERE (.+))?$/.exec(text);
    if (!sel) throw new Error(`unsupported sql: ${text}`);
    const name = sel[1];
    if (name === undefined) throw new Error(`unsupported sql: ${text}`);
    const at = { i: 0 };
    const pred = compile(sel[2], args, at);
    if (at.i !== args.length) throw new Error(`unused sql values: ${text}`);
    return bag(name)
      .filter(pred)
      .map((row) => ({ ...row }));
  };
  const run = (sql: string, ...args: unknown[]): { changes: number } => {
    const text = sql.replace(/\s+/g, " ").trim();
    const at = { i: 0 };
    const insert = /^INSERT INTO (\w+) \(([^)]+)\) VALUES \(([^)]+)\)$/.exec(text);
    if (insert) {
      const name = insert[1];
      const colSql = insert[2];
      const valSql = insert[3];
      if (name === undefined || colSql === undefined || valSql === undefined)
        throw new Error(`unsupported sql: ${text}`);
      const cols = colSql.split(",").map((col) => col.trim());
      const marks = valSql.split(",").map((mark) => mark.trim());
      if (marks.some((mark) => mark !== "?") || marks.length !== cols.length)
        throw new Error(`unsupported sql: ${text}`);
      const row: Row = {};
      for (const col of cols) row[col] = take(args, at);
      if (at.i !== args.length) throw new Error(`unused sql values: ${text}`);
      bag(name).push(row);
      return { changes: 1 };
    }
    const update = /^UPDATE (\w+) SET (.+) WHERE (.+)$/.exec(text);
    if (update) {
      const name = update[1];
      const setSql = update[2];
      const where = update[3];
      if (name === undefined || setSql === undefined || where === undefined)
        throw new Error(`unsupported sql: ${text}`);
      const assigns: { col: string; val: unknown }[] = [];
      for (const part of setSql.split(", ")) {
        const m = /^(\w+) = \?$/.exec(part);
        if (!m || m[1] === undefined) throw new Error(`bad assignment ${part}`);
        assigns.push({ col: m[1], val: take(args, at) });
      }
      const pred = compile(where, args, at);
      if (at.i !== args.length) throw new Error(`unused sql values: ${text}`);
      let changes = 0;
      for (const row of bag(name)) {
        if (!pred(row)) continue;
        for (const assign of assigns) row[assign.col] = assign.val;
        changes += 1;
      }
      return { changes };
    }
    const del = /^DELETE FROM (\w+)(?: WHERE (.+))?$/.exec(text);
    if (!del || del[1] === undefined) throw new Error(`unsupported sql: ${text}`);
    const name = del[1];
    const pred = compile(del[2], args, at);
    if (at.i !== args.length) throw new Error(`unused sql values: ${text}`);
    const kept: Row[] = [];
    let changes = 0;
    for (const row of bag(name)) {
      if (pred(row)) changes += 1;
      else kept.push(row);
    }
    tables.set(name, kept);
    return { changes };
  };
  // a transaction, as the host's database has: a throw puts every table back as it was
  const batch = <T>(fn: () => T): T => {
    const saved = new Map([...tables].map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
    try {
      return fn();
    } catch (e) {
      for (const [name, rows] of saved) {
        const live = bag(name);
        live.length = 0;
        live.push(...rows);
      }
      for (const name of tables.keys()) if (!saved.has(name)) bag(name).length = 0;
      throw e;
    }
  };
  return { all, run, batch, rows: (table) => bag(table).map((row) => ({ ...row })) } as ReturnType<typeof memoryDb>;
}

function spaceSeal(key: Uint8Array): Ctx["seal"] {
  return {
    seal(plain: Uint8Array, scope: string): Sealed {
      const box = aesWrap(key, plain, scope);
      return { keyId: "space-key", nonce: box.iv, bytes: JSON.stringify({ ct: box.ct, tag: box.tag, aad: scope }) };
    },
    unseal(sealed: Sealed): Uint8Array {
      if (sealed.keyId !== "space-key") throw new Error("wrong key");
      const parsed: unknown = JSON.parse(sealed.bytes);
      if (parsed === null || typeof parsed !== "object") throw new Error("bad box");
      const box = parsed as { ct?: unknown; tag?: unknown; aad?: unknown };
      if (typeof box.ct !== "string" || typeof box.tag !== "string" || typeof box.aad !== "string")
        throw new Error("bad box");
      return aesUnwrap(key, { iv: sealed.nonce, ct: box.ct, tag: box.tag }, box.aad);
    },
  };
}

function open(): { ctx: Ctx; events: { name: string; payload: unknown }[]; db: ReturnType<typeof memoryDb> } {
  const db = memoryDb();
  const events: { name: string; payload: unknown }[] = [];
  let clock = 1_760_000_000_000;
  const key = new Uint8Array(32);
  for (let i = 0; i < key.length; i++) key[i] = (i * 17 + 3) & 0xff;
  const ctx: Ctx = {
    space: "spc_test",
    principal: { kind: "person", id: "per_maya" },
    trace: { traceId: "a".repeat(32), spanId: "b".repeat(16) },
    origin: "user",
    depth: 0,
    now: () => {
      clock += 1;
      return clock;
    },
    db,
    emit: <T>(name: string, _subject: string, payload: T): EventEnvelope<T> => {
      events.push({ name, payload });
      return {
        seq: events.length,
        id: `evt_${events.length}`,
        type: name,
        sv: 1,
        hlc: String(clock),
        at: clock,
        traceId: "a".repeat(32),
        actor: "per_maya",
        depth: 0,
        label: 0,
        vis: "space",
        enc: 0,
        payload,
      };
    },
    call: async (cap: string) => {
      if (cap === "host.hook.call.governance.on_hold") return { held: [], overridden: false }; // nothing is on legal hold here
      throw new Error("call is not used");
    },
    authorize: () => ({ effect: "allow", reason: "test", decisionId: "dec_test" }),
    vault: { fill: async () => {}, use: (handle: string) => ({ handle }) },
    http: async () => ({ status: 0, text: async () => "" }),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    schedule: async () => "sch_test",
    seal: spaceSeal(key),
  };
  return { ctx, events, db };
}

async function expectCode(code: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    assert.ok(e instanceof VyreErr, e instanceof Error ? e.message : "throw");
    assert.equal(e.error.code, code);
    return;
  }
  assert.fail(`expected ${code}`);
}

function idOf(v: string | undefined, label: string): string {
  if (typeof v !== "string" || v.length === 0) assert.fail(label);
  return v;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

test("the migration and the entity schema are the tables the tree writes", () => {
  const migration = readFileSync(join(here, "../migrations/0001_files_tree.sql"), "utf8");
  const schema = readFileSync(join(here, "../../../generated/modules/files/schema.sql"), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS files_folder/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS files_blob/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS files_recent/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS files_trash/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS "files_file"/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS "files_file_version"/);
  assert.equal(seed.table, "files_folder");
  assert.equal(seed.rows.length, 0);
  assert.equal(seed.knowledge.length, 2);
  const db = memoryDb();
  db.run(
    "INSERT INTO files_folder (id, parent_id, name, deleted_at) VALUES (?, ?, ?, ?)",
    "fld_1",
    null,
    "Personal",
    null,
  );
  assert.equal(
    db.all("SELECT * FROM files_folder WHERE parent_id IS NULL AND name = ? AND deleted_at IS NULL", "Personal").length,
    1,
  );
  assert.equal(db.all("SELECT * FROM files_folder WHERE parent_id = ? AND deleted_at IS NULL", "fld_x").length, 0);
  db.run("UPDATE files_folder SET name = ? WHERE id = ?", "Library", "fld_1");
  const renamed = db.all("SELECT * FROM files_folder WHERE id = ?", "fld_1")[0] as Row;
  assert.equal(renamed.name, "Library");
  db.run("DELETE FROM files_folder WHERE id = ?", "fld_1");
  assert.equal(db.all("SELECT * FROM files_folder").length, 0);
});

test("folder sensitivity reaches Access while lists, counts and Recent omit children the caller cannot view", async () => {
  const { ctx } = open();
  const labels: Array<{ id: string; type: "folder"; label: string }> = [];
  try {
    const roots = await handlers["files.tree"](ctx, {});
    const personalId = idOf(roots.roots.find((root) => root.key === "personal")?.folderId, "personal");
    const secret = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Secret" });
    const nested = await handlers["files.folder.create"](ctx, { parentId: secret.folder.folderId, name: "Nested" });
    const note = await handlers["files.create"](ctx, {
      folderId: secret.folder.folderId,
      name: "private.txt",
      content: { text: "private" },
    });
    const trashedFolder = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Trashed secret" });
    const trashedFile = await handlers["files.create"](ctx, {
      folderId: personalId,
      name: "trashed-private.txt",
      content: { text: "private" },
    });
    await handlers["files.folder.delete"](ctx, { folderId: trashedFolder.folder.folderId });
    await handlers["files.delete"](ctx, { fileId: trashedFile.file.fileId });

    configureFilesHost({
      resources: {
        ensure: async () => {},
        setLabel: async (r) => {
          labels.push(r);
        },
      },
    });
    // The memory DB intentionally implements only the SQL under test; roots were already
    // initialized above, so bypass their host registration query for this focused call.
    await handlers["files.folder.settings"](
      {
        ...ctx,
        db: {
          ...ctx.db,
          all: (sql, ...args) => (sql.startsWith("SELECT id, parent_id") ? [] : ctx.db.all(sql, ...args)),
        },
      },
      { folderId: secret.folder.folderId, label: "restricted" },
    );
    assert.deepEqual(labels, [{ id: secret.folder.folderId, type: "folder", label: "restricted" }]);
    configureFilesHost(null);

    const hidden = new Set([
      secret.folder.folderId,
      nested.folder.folderId,
      note.file.fileId,
      trashedFolder.folder.folderId,
      trashedFile.file.fileId,
    ]);
    ctx.authorize = (_action, resource) =>
      hidden.has(resource.id)
        ? { effect: "deny", reason: "test", decisionId: "dec_deny" }
        : { effect: "allow", reason: "test", decisionId: "dec_allow" };
    const listed = await handlers["files.list"](ctx, { folder: personalId });
    assert.deepEqual(listed.folders, []);
    assert.deepEqual(listed.files, []);
    assert.equal(listed.total, 0);
    assert.deepEqual((await handlers["files.recent"](ctx, {})).files, [], "Recent does not reveal a denied child");
    const tree = await handlers["files.tree"](ctx, {});
    assert.equal(
      tree.roots.find((root) => root.key === "personal")?.count,
      0,
      "the root count includes only visible children",
    );
    assert.equal(
      tree.roots.find((root) => root.key === "trash")?.count,
      0,
      "the Trash badge includes only visible children",
    );
    assert.deepEqual(
      await handlers["files.trash.list"](ctx, {}),
      { files: [], folders: [], total: 0 },
      "Trash does not reveal denied roots",
    );
    const ownerView: Ctx = { ...ctx, authorize: () => ({ effect: "allow", reason: "test", decisionId: "dec_allow" }) };
    const folder = await handlers["files.folder.get"](ownerView, { folderId: secret.folder.folderId });
    ctx.authorize = (_action, resource) =>
      resource.id === nested.folder.folderId || resource.id === note.file.fileId
        ? { effect: "deny", reason: "test", decisionId: "dec_deny" }
        : { effect: "allow", reason: "test", decisionId: "dec_allow" };
    const callerView = await handlers["files.folder.get"](ctx, { folderId: secret.folder.folderId });
    assert.deepEqual([folder.folder.folderCount, folder.folder.fileCount], [1, 1]);
    assert.deepEqual(
      [callerView.folder.folderCount, callerView.folder.fileCount],
      [0, 0],
      "folder counts exclude denied grandchildren",
    );
  } finally {
    configureFilesHost(null);
  }
});

test("tree roots, create, move, versions and path rewrite", async () => {
  const { ctx, events } = open();
  const tree = await handlers["files.tree"](ctx, {});
  assert.deepEqual(
    tree.roots.map((root) => root.key),
    seed.roots.map((root) => root.key),
  );
  const knowledge = tree.roots.find((root) => root.key === "knowledge");
  assert.equal(knowledge?.kind, "folder");
  assert.equal(knowledge?.count, 2);
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");

  const notes = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Notes" });
  assert.equal(notes.folder.path, "Personal/Notes");
  const inner = await handlers["files.folder.create"](ctx, { parentId: notes.folder.folderId, name: "Inner" });
  const created = await handlers["files.create"](ctx, {
    folderId: inner.folder.folderId,
    name: "plan.md",
    content: { text: "v1" },
  });
  assert.equal(created.file.version, 1);
  assert.equal(created.file.kind, "markdown");
  const fileId = created.file.fileId;

  const listed = await handlers["files.list"](ctx, { folder: inner.folder.folderId });
  assert.deepEqual(
    listed.files.map((file) => file.name),
    ["plan.md"],
  );
  assert.equal(listed.total, 1);
  const first = await handlers["files.read"](ctx, { fileId });
  assert.equal(first.text, "v1");
  assert.equal(first.truncated, false);

  const written = await handlers["files.write"](ctx, {
    fileId,
    content: { text: "v2" },
    baseVersion: 1,
    reason: "edit",
  });
  assert.equal(written.file.version, 2);
  const second = await handlers["files.read"](ctx, { fileId });
  assert.equal(second.text, "v2");
  await expectCode("validation.version_conflict", () =>
    handlers["files.write"](ctx, { fileId, content: { text: "stale" }, baseVersion: 1 }),
  );

  const versions = await handlers["files.versions"](ctx, { fileId });
  assert.equal(versions.versions.length, 2);
  const oldest = versions.versions.find((version) => version.n === 1);
  const oldestId = idOf(oldest?.versionId, "version 1");
  const oldRead = await handlers["files.read"](ctx, { fileId, versionId: oldestId });
  assert.equal(oldRead.text, "v1");
  assert.equal(oldRead.version, 1);
  const restored = await handlers["files.restore_version"](ctx, { fileId, versionId: oldestId });
  assert.equal(restored.file.version, 3);
  const current = await handlers["files.read"](ctx, { fileId });
  assert.equal(current.text, "v1");

  const renamed = await handlers["files.folder.rename"](ctx, { folderId: notes.folder.folderId, name: "Docs" });
  assert.equal(renamed.folder.path, "Personal/Docs");
  const movedInner = await handlers["files.folder.get"](ctx, { folderId: inner.folder.folderId });
  assert.equal(movedInner.folder.path, "Personal/Docs/Inner");
  await handlers["files.move"](ctx, { fileId, toFolderId: notes.folder.folderId });
  const docs = await handlers["files.list"](ctx, { folder: notes.folder.folderId });
  assert.deepEqual(
    docs.folders.map((folder) => folder.name),
    ["Inner"],
  );
  assert.deepEqual(
    docs.files.map((file) => file.name),
    ["plan.md"],
  );
  const empty = await handlers["files.list"](ctx, { folder: inner.folder.folderId });
  assert.equal(empty.files.length, 0);
  const resolved = await handlers["files.resolve"](ctx, { path: "Personal/Docs/plan.md" });
  assert.equal(resolved.kind, "file");
  assert.equal(resolved.fileId, fileId);

  const names = events.map((event) => event.name);
  assert.ok(names.includes("folder.created"));
  assert.ok(names.includes("file.created"));
  assert.ok(names.includes("file.version_added"));
  assert.ok(names.includes("folder.renamed"));
  assert.ok(names.includes("file.moved"));
});

test("a folder is deleted to Trash, restored, and moved to the top of its tree with no destination given", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const outer = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Outer" });
  const inner = await handlers["files.folder.create"](ctx, { parentId: outer.folder.folderId, name: "Inner" });
  await handlers["files.folder.delete"](ctx, { folderId: inner.folder.folderId });
  assert.deepEqual(
    (await handlers["files.trash.list"](ctx, {})).folders.map((f) => f.name),
    ["Inner"],
  );
  const back = await handlers["files.folder.restore"](ctx, { folderId: inner.folder.folderId });
  assert.equal(back.folder.parentId, outer.folder.folderId);
  const top = await handlers["files.folder.move"](ctx, { folderId: inner.folder.folderId });
  assert.equal(top.folder.parentId, personalId, "no destination means the top of its own tree");
  assert.equal(top.folder.path, "Personal/Inner");
  const topList = await handlers["files.list"](ctx, { folder: personalId });
  assert.ok(topList.folders.some((f) => f.name === "Inner") && topList.folders.some((f) => f.name === "Outer"));
  await expectCode("validation.precondition_failed", () =>
    handlers["files.folder.move"](ctx, { folderId: personalId }),
  );
});

test("trash restore brings back a file and a folder with its children", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const box = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Box" });
  const made = await handlers["files.create"](ctx, {
    folderId: box.folder.folderId,
    name: "a.txt",
    content: { text: "keep" },
  });
  const beside = await handlers["files.create"](ctx, {
    folderId: personalId,
    name: "beside.txt",
    content: { text: "side" },
  });
  const fileId = made.file.fileId;

  await handlers["files.folder.delete"](ctx, { folderId: box.folder.folderId });
  await expectCode("validation.precondition_failed", () =>
    handlers["files.list"](ctx, { folder: box.folder.folderId }),
  );
  await expectCode("validation.precondition_failed", () =>
    handlers["files.write"](ctx, { fileId, content: { text: "no" } }),
  );
  await expectCode("validation.precondition_failed", () => handlers["files.restore"](ctx, { fileId }));
  const held = await handlers["files.read"](ctx, { fileId });
  assert.equal(held.text, "keep");
  const trashed = await handlers["files.trash.list"](ctx, {});
  assert.deepEqual(
    trashed.folders.map((folder) => folder.name),
    ["Box"],
  );
  assert.equal(trashed.files.length, 0);
  assert.equal(trashed.total, 1);
  const during = await handlers["files.tree"](ctx, {});
  assert.equal(during.roots.find((root) => root.key === "trash")?.count, 1);

  const back = await handlers["files.folder.restore"](ctx, { folderId: box.folder.folderId });
  assert.equal(back.folder.name, "Box");
  const again = await handlers["files.read"](ctx, { fileId });
  assert.equal(again.text, "keep");
  const kids = await handlers["files.list"](ctx, { folder: box.folder.folderId });
  assert.deepEqual(
    kids.files.map((file) => file.name),
    ["a.txt"],
  );
  const cleared = await handlers["files.trash.list"](ctx, {});
  assert.equal(cleared.total, 0);

  await handlers["files.delete"](ctx, { fileId: beside.file.fileId });
  const recent = await handlers["files.recent"](ctx, {});
  assert.equal(
    recent.files.some((file) => file.fileId === beside.file.fileId),
    false,
  );
  const fileTrash = await handlers["files.trash.list"](ctx, {});
  assert.deepEqual(
    fileTrash.files.map((file) => file.name),
    ["beside.txt"],
  );
  const restored = await handlers["files.restore"](ctx, { fileId: beside.file.fileId });
  assert.equal(restored.file.deletedAt, undefined);
  const side = await handlers["files.read"](ctx, { fileId: beside.file.fileId });
  assert.equal(side.text, "side");
  const after = await handlers["files.trash.list"](ctx, {});
  assert.equal(after.total, 0);
});

test("blobs are sealed, deduped, rejected when tampered, and kept while a version still points at them", async () => {
  const { ctx, db } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const plain = new TextEncoder().encode("sealed notes");
  const first = await handlers["files.create"](ctx, {
    folderId: personalId,
    name: "a.txt",
    content: { text: "sealed notes" },
  });
  const second = await handlers["files.create"](ctx, {
    folderId: personalId,
    name: "b.txt",
    content: { text: "sealed notes" },
  });
  const blobs = db.rows("files_blob");
  assert.equal(blobs.length, 1);
  const blob = blobs[0];
  assert.ok(blob);
  assert.equal(blob.refs, 2);
  assert.equal(blob.hash, await sha256(plain));
  assert.equal(String(blob.bytes).includes("sealed notes"), false);
  assert.equal(
    blob.scope,
    boundedScope("files.blob", ctx.space, String(blob.id)),
    "bound to the Space and the blob through a digest, so it stays a short name",
  );
  const readA = await handlers["files.read"](ctx, { fileId: first.file.fileId });
  const readB = await handlers["files.read"](ctx, { fileId: second.file.fileId });
  assert.equal(readA.text, "sealed notes");
  assert.equal(readB.text, "sealed notes");

  const tampered = `${String(blob.bytes).slice(0, -1)}x`;
  db.run("UPDATE files_blob SET bytes = ? WHERE id = ?", tampered, blob.id);
  await expectCode("internal.unexpected", () => handlers["files.read"](ctx, { fileId: first.file.fileId }));

  const shared = open();
  const sharedTree = await handlers["files.tree"](shared.ctx, {});
  const sharedPersonal = idOf(sharedTree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const left = await handlers["files.create"](shared.ctx, {
    folderId: sharedPersonal,
    name: "left.txt",
    content: { text: "same" },
  });
  const right = await handlers["files.create"](shared.ctx, {
    folderId: sharedPersonal,
    name: "right.txt",
    content: { text: "same" },
  });
  assert.equal(shared.db.rows("files_blob")[0]?.refs, 2);
  await handlers["files.delete"](shared.ctx, { fileId: left.file.fileId });
  const emptied = await handlers["files.trash.empty"](shared.ctx, {});
  assert.equal(emptied.purged, 1);
  assert.equal(shared.db.rows("files_blob")[0]?.refs, 1);
  const still = await handlers["files.read"](shared.ctx, { fileId: right.file.fileId });
  assert.equal(still.text, "same");
  const healthy = await handlers["files.health"](shared.ctx, {});
  assert.equal(healthy.state, "healthy");

  const uploaded = open();
  const upTree = await handlers["files.tree"](uploaded.ctx, {});
  const upPersonal = idOf(upTree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const body = new TextEncoder().encode("from upload");
  const slot = await handlers["files.upload_url"](uploaded.ctx, { size: body.byteLength, mime: "text/plain" });
  const token = slot.url.split("token=")[1];
  assert.equal(typeof token, "string");
  const stored = await putUploadedBytes(uploaded.ctx, slot.blobId, token ?? "", body);
  assert.equal(stored.size, body.byteLength);
  assert.equal(stored.hash, await sha256(body));
  const waiting = await handlers["files.health"](uploaded.ctx, {});
  assert.equal(waiting.state, "degraded");
  const filed = await handlers["files.create"](uploaded.ctx, {
    folderId: upPersonal,
    name: "up.txt",
    content: { blobId: slot.blobId },
  });
  const round = await handlers["files.read"](uploaded.ctx, { fileId: filed.file.fileId });
  assert.equal(round.text, "from upload");
  const ready = await handlers["files.health"](uploaded.ctx, {});
  assert.equal(ready.state, "healthy");
  assert.equal(uploaded.db.rows("files_upload").length, 0);
});

test("recent projection keeps the newest open and drops a deleted file", async () => {
  const { ctx, db } = open();
  const recent = inline["files.recent"];
  assert.equal(recent?.mode, "inline");
  assert.ok(recent);
  const enc = new TextEncoder();
  const event = (at: number, fileId: string) => ({
    at,
    actor: "per_maya",
    payload: enc.encode(JSON.stringify({ fileId })),
  });
  recent.reset(db);
  recent.on["file.created"](db, event(10, "fil_a"));
  recent.on["file.created"](db, event(5, "fil_a"));
  const held = db.rows("files_recent");
  assert.equal(held.length, 1);
  assert.equal(held[0]?.at, 10);
  recent.on["file.version_added"](db, event(20, "fil_a"));
  assert.equal(db.rows("files_recent")[0]?.at, 20);
  recent.on["file.deleted"](db, event(30, "fil_a"));
  assert.equal(db.rows("files_recent").length, 0);
  recent.on["file.created"](db, { at: 40, actor: "per_maya", payload: enc.encode("{") });
  assert.equal(db.rows("files_recent").length, 0);

  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const first = await handlers["files.create"](ctx, {
    folderId: personalId,
    name: "one.txt",
    content: { text: "one" },
  });
  const second = await handlers["files.create"](ctx, {
    folderId: personalId,
    name: "two.txt",
    content: { text: "two" },
  });
  const list = await handlers["files.recent"](ctx, {});
  assert.deepEqual(
    list.files.map((file) => file.fileId),
    [second.file.fileId, first.file.fileId],
  );
  const counted = await handlers["files.tree"](ctx, {});
  assert.equal(counted.roots.find((root) => root.key === "recent")?.count, 2);
});

test("files.star is mine alone, shows on the file rows, and says so once", async () => {
  const { ctx, events } = open();
  const personalId = idOf(
    (await handlers["files.tree"](ctx, {})).roots.find((root) => root.key === "personal")?.folderId,
    "personal",
  );
  const made = await handlers["files.create"](ctx, { folderId: personalId, name: "a.md", content: { text: "x" } });
  const fileId = made.file.fileId;
  assert.equal(made.file.starred, false);
  assert.equal(made.file.conflict, false);
  const on = await handlers["files.star"](ctx, { fileId, starred: true });
  assert.equal(on.file.starred, true);
  assert.equal((await handlers["files.list"](ctx, { folder: personalId })).files[0]?.starred, true);
  await handlers["files.star"](ctx, { fileId, starred: true });
  assert.equal(events.filter((e) => e.name === "file.starred").length, 1, "starring again changes nothing");
  const other: Ctx = { ...ctx, principal: { kind: "person", id: "per_omar" } };
  assert.equal((await handlers["files.get"](other, { fileId })).file.starred, false, "someone else's view has no star");
  const off = await handlers["files.star"](ctx, { fileId, starred: false });
  assert.equal(off.file.starred, false);
  assert.equal(events.filter((e) => e.name === "file.starred").length, 2);
  await expectCode("validation.bad_input", () => handlers["files.star"](ctx, { fileId, starred: "yes" }));
});

test("a file with a collided staged change in an open changeset carries the conflict flag", async () => {
  const { ctx, db } = open();
  const personalId = idOf(
    (await handlers["files.tree"](ctx, {})).roots.find((root) => root.key === "personal")?.folderId,
    "personal",
  );
  const made = await handlers["files.create"](ctx, { folderId: personalId, name: "c.md", content: { text: "x" } });
  const fileId = made.file.fileId;
  db.run("INSERT INTO files_changeset (id, state) VALUES (?, ?)", "chg_1", "open");
  db.run(
    "INSERT INTO files_changeset_file (changeset_id, path, file_id, conflict) VALUES (?, ?, ?, ?)",
    "chg_1",
    "c.md",
    fileId,
    1,
  );
  // each call has its own ctx in the host (flags are read once per call), so the test asks with a fresh one
  assert.equal((await handlers["files.get"]({ ...ctx }, { fileId })).file.conflict, true);
  db.run("UPDATE files_changeset SET state = ? WHERE id = ?", "approved", "chg_1");
  assert.equal(
    (await handlers["files.get"]({ ...ctx }, { fileId })).file.conflict,
    false,
    "a settled changeset holds no conflict",
  );
});

test("folders and tree roots say whether they belong to an agent, a project or the Space, with the id", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  assert.deepEqual(tree.roots.find((r) => r.key === "agents")?.subject, { kind: "agent" });
  assert.deepEqual(tree.roots.find((r) => r.key === "projects")?.subject, { kind: "project" });
  assert.deepEqual(tree.roots.find((r) => r.key === "channels")?.subject, { kind: "space" });
  const agentsId = idOf(tree.roots.find((r) => r.key === "agents")?.folderId, "agents");
  const mine = await handlers["files.folder.create"](ctx, {
    parentId: agentsId,
    name: "Scout",
    subject: { kind: "agent", id: "agt_scout1" },
  });
  assert.deepEqual(mine.folder.subject, { kind: "agent", id: "agt_scout1" });
  const inner = await handlers["files.folder.create"](ctx, { parentId: mine.folder.folderId, name: "Notes" });
  assert.deepEqual(
    inner.folder.subject,
    { kind: "agent", id: "agt_scout1" },
    "a folder below it belongs to the same agent",
  );
  const plain = await handlers["files.folder.create"](ctx, {
    parentId: idOf(tree.roots.find((r) => r.key === "channels")?.folderId, "channels"),
    name: "General",
  });
  assert.deepEqual(plain.folder.subject, { kind: "space" });
  await expectCode("validation.bad_input", () =>
    handlers["files.folder.create"](ctx, { parentId: agentsId, name: "Bad", subject: { kind: "space", id: "x" } }),
  );
});
// run on the final commit of P-CC_27

test("an upload slot takes its bytes once: a used slot, a wrong token, a wrong size and an expired slot are refused", async () => {
  const { ctx, db } = open();
  const body = new TextEncoder().encode("one time");
  const slot = await handlers["files.upload_url"](ctx, { size: body.byteLength });
  const token = slot.url.split("token=")[1] ?? "";
  await assert.rejects(
    () => putUploadedBytes(ctx, slot.blobId, "not-the-token", body),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.not_found",
  );
  await assert.rejects(
    () => putUploadedBytes(ctx, slot.blobId, token, new TextEncoder().encode("different size!")),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.bad_input",
  );
  await putUploadedBytes(ctx, slot.blobId, token, body);
  await assert.rejects(
    () => putUploadedBytes(ctx, slot.blobId, token, body),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.not_found",
    "the slot is gone after one use",
  );
  await assert.rejects(
    () => putUploadedBytes(ctx, "blb_00000000000000000000000000000000", token, body),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.not_found",
    "a slot this Space never made",
  );
  const late = await handlers["files.upload_url"](ctx, { size: body.byteLength });
  assert.equal(
    db.run("UPDATE files_upload SET expires_at = ? WHERE id = ?", 1, late.blobId).changes,
    1,
    "the slot's stored expiry is moved into the past",
  );
  await assert.rejects(
    () => putUploadedBytes(ctx, late.blobId, late.url.split("token=")[1] ?? "", body),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.precondition_failed",
    "an expired slot",
  );
});

test("a file over the direct-write limit is refused in words that give the limit and what to do (13 Nov 2026: an agent's files.create was too large and it was not told how large)", async () => {
  const { ctx } = open();
  const roots = await handlers["files.tree"](ctx, {});
  const folderId = idOf(roots.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const err = await handlers["files.create"](ctx, {
    folderId,
    name: "big.txt",
    content: { text: "a".repeat(300 * 1024) },
  }).then(
    () => null,
    (e: { error?: { code?: string; message?: string } }) => e,
  );
  assert.equal(err?.error?.code, "validation.too_large");
  assert.match(err?.error?.message ?? "", /256 KB/);
  assert.match(err?.error?.message ?? "", /smaller|split|parts/i);
});

test("a file the document fill makes can be larger than a direct write: 400 KB and 2 MB are stored and read back byte for byte; the same call from anyone else is still refused", async () => {
  const { ctx } = open();
  const fill = { ...ctx, callerCap: "documents.fill", depth: 1 } as Ctx;
  const roots = await handlers["files.tree"](ctx, {});
  const folderId = idOf(roots.roots.find((root) => root.key === "personal")?.folderId, "personal");
  for (const size of [400 * 1024, 2 * 1024 * 1024]) {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
    const made = await handlers["files.create"](fill, {
      folderId,
      name: `letterhead-${size}.docx`,
      content: { base64: bytes.toString("base64") },
    });
    assert.equal(made.file.size, size);
    const back = (await handlers["files.read"](ctx, { fileId: made.file.fileId, as: "base64" })) as {
      base64?: string;
    };
    assert.ok(back.base64 !== undefined, "the whole file came back");
    assert.ok(Buffer.from(back.base64, "base64").equals(bytes), `${size} bytes read back byte for byte`);
    const refused = await handlers["files.create"](ctx, {
      folderId,
      name: `direct-${size}.docx`,
      content: { base64: bytes.toString("base64") },
    }).then(
      () => null,
      (e: { error?: { code?: string } }) => e,
    );
    assert.equal(refused?.error?.code, "validation.too_large", "a direct write keeps its limit");
  }
});

test("files.create_many makes every file of the call in one folder, or none when one name is taken", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const folder = (await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Batch" })).folder.folderId;
  const made = await handlers["files.create_many"](ctx, {
    folderId: folder,
    files: [
      { name: "a.json", content: { text: "{}" }, mime: "application/json" },
      { name: "b.md", content: { text: "# b" } },
      { name: "c.txt", content: { text: "c" } },
    ],
  });
  assert.deepEqual(
    made.files.map((f) => f.name),
    ["a.json", "b.md", "c.txt"],
  );
  assert.equal(made.files[1]!.kind, "markdown");
  const listed = await handlers["files.list"](ctx, { folder });
  assert.equal(listed.total, 3);
  // a name that is taken, or named twice in the call, is refused
  await assert.rejects(
    handlers["files.create_many"](ctx, { folderId: folder, files: [{ name: "a.json", content: { text: "x" } }] }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.duplicate",
  );
  await assert.rejects(
    handlers["files.create_many"](ctx, {
      folderId: folder,
      files: [
        { name: "d.txt", content: { text: "x" } },
        { name: "d.txt", content: { text: "y" } },
      ],
    }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.duplicate",
  );
  // an empty list, and more than 200 files, are refused
  await assert.rejects(
    handlers["files.create_many"](ctx, { folderId: folder, files: [] }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.bad_input",
  );
  await assert.rejects(
    handlers["files.create_many"](ctx, {
      folderId: folder,
      files: Array.from({ length: 201 }, (_, i) => ({ name: `f${i}.txt` })),
    }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.bad_input",
  );
});

test("text content is text: a string written under a binary name is never classed as a PDF, a workbook or a picture", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const folder = (await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Texty" })).folder.folderId;
  const names = ["report.pdf", "sheet.xlsx", "photo.png", "memo.docx", "notes.md", "data.csv", "logo.svg", "run.py"];
  const made = await handlers["files.create_many"](ctx, {
    folderId: folder,
    files: names.map((name) => ({ name, content: { text: "hello" } })),
  });
  const by = new Map(made.files.map((f) => [f.name, f]));
  for (const n of ["report.pdf", "sheet.xlsx", "photo.png", "memo.docx"]) {
    assert.equal(by.get(n)!.kind, "text", `${n} holds text`);
    assert.equal(by.get(n)!.mime, "text/plain", `${n} is served as text`);
  }
  assert.equal(by.get("notes.md")!.kind, "markdown");
  assert.equal(by.get("data.csv")!.kind, "spreadsheet", "a csv is text on disk and keeps its viewer");
  assert.equal(by.get("logo.svg")!.kind, "image");
  assert.equal(by.get("run.py")!.kind, "code");
  // one files.create keeps the name's kind (a mount makes a placeholder of text under a document's name)
  const single = await handlers["files.create"](ctx, { folderId: folder, name: "single.pdf", content: { text: "x" } });
  assert.equal(single.file.kind, "pdf");
});

test("a folder and the news of it are saved together: when the news cannot be kept, the folder is not there either", async () => {
  const { ctx, db } = open();
  const roots = (await handlers["files.tree"](ctx, {})) as { roots: { folderId: string }[] };
  const before = db.rows("files_folder").length;
  const refusing = { ...ctx, emit: () => { throw new Error("cannot be kept"); } } as never;
  await assert.rejects(async () => handlers["files.folder.create"](refusing, { parentId: roots.roots[0]!.folderId, name: "Lost" }));
  assert.equal(db.rows("files_folder").length, before);
});

test("files.create_many refuses a call over 25 MB in words, before any file is made", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const folder = (await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Huge" })).folder.folderId;
  const files = Array.from({ length: 110 }, (_, i) => ({
    name: `f${i}.txt`,
    content: { text: `${i}`.padEnd(250_000, "x") },
  }));
  await assert.rejects(
    handlers["files.create_many"](ctx, { folderId: folder, files }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.too_large" && /25 MB/.test(e.error.message),
  );
  assert.equal((await handlers["files.list"](ctx, { folder })).total, 0, "nothing was made");
});

test("files.create_many is all or none: a refused call leaves no file, version or stored content, and a server without a transaction refuses it in words", async () => {
  const { ctx, db } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const folder = (await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Whole" })).folder.folderId;
  const count = () => [
    db.rows("files_file").length,
    db.rows("files_file_version").length,
    db.rows("files_blob").length,
  ];
  const before = count();
  await assert.rejects(
    handlers["files.create_many"](ctx, {
      folderId: folder,
      files: [
        { name: "one.txt", content: { text: "first" } },
        { name: "two.txt", content: { text: "second" } },
        { name: "one.txt", content: { text: "again" } },
      ],
    }),
    (e: unknown) => e instanceof VyreErr && e.error.code === "validation.duplicate",
  );
  assert.deepEqual(count(), before, "no file, no version, no blob");
  const bare = { ...ctx, db: { all: ctx.db.all, run: ctx.db.run } } as Ctx;
  await assert.rejects(
    handlers["files.create_many"](bare, { folderId: folder, files: [{ name: "x.txt", content: { text: "x" } }] }),
    (e: unknown) => e instanceof VyreErr && /one step/.test(e.error.message),
  );
  assert.deepEqual(count(), before, "nothing was written without a transaction");
});

test("a person's Personal folder is made when their account exists, once, and never for an agent or another kind (#871)", async () => {
  const { consumers } = await import("../impl.ts");
  const run = consumers["files.personal_on_join"].run;
  const { ctx } = open();
  const personalRows = (): Row[] =>
    (ctx.db as ReturnType<typeof memoryDb>)
      .rows("files_folder")
      .filter((r) => String(r.root_key ?? "").startsWith("personal:"));
  assert.deepEqual(await run(ctx as never, { payload: { principalId: "usr_new_member", kind: "person" } }), [
    "usr_new_member personal folder",
  ]);
  assert.equal(personalRows().filter((r) => r.root_key === "personal:usr_new_member").length, 1, "the folder exists");
  assert.equal(personalRows().find((r) => r.root_key === "personal:usr_new_member")?.owner, "usr_new_member");
  await run(ctx as never, { payload: { principalId: "usr_new_member", kind: "person" } });
  assert.equal(
    personalRows().filter((r) => r.root_key === "personal:usr_new_member").length,
    1,
    "a repeat makes no second one",
  );
  const before = personalRows().length;
  assert.deepEqual(await run(ctx as never, { payload: { principalId: "agt_dex", kind: "agent" } }), []);
  assert.deepEqual(await run(ctx as never, { payload: { principalId: "svc_x", kind: "service" } }), []);
  assert.equal(personalRows().length, before, "no folder for an agent or a service");
});

test("a folder row says when it last changed and who made it: the latest file in it, or its own time when empty", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const made = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Intake" });
  assert.equal(typeof made.folder.updatedAt, "number", "an empty folder carries its own time");
  assert.ok(made.folder.updatedAt! > 0);
  assert.equal(made.folder.createdBy, ctx.principal.id, "made by the person who made it");
  const empty = (await handlers["files.list"](ctx, { folder: personalId })).folders.find((f) => f.name === "Intake");
  assert.equal(empty?.updatedAt, made.folder.updatedAt);
  await handlers["files.create"](ctx, { folderId: made.folder.folderId, name: "a.md", content: { text: "v1" } });
  const filled = (await handlers["files.list"](ctx, { folder: personalId })).folders.find((f) => f.name === "Intake");
  assert.ok(filled!.updatedAt! >= made.folder.updatedAt!, "a file in it moves the time on, never back");
});

test("a folder row's updatedAt follows the files THIS reader may see: a member who cannot see file X gets the folder's time, the owner gets X's", async () => {
  const { ctx } = open();
  const tree = await handlers["files.tree"](ctx, {});
  const personalId = idOf(tree.roots.find((root) => root.key === "personal")?.folderId, "personal");
  const shared = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Shared plans" });
  const folderTime = shared.folder.updatedAt!;
  const x = await handlers["files.create"](ctx, {
    folderId: shared.folder.folderId,
    name: "x.md",
    content: { text: "private change" },
  });
  const xTime = x.file.updatedAt;
  assert.ok(xTime > folderTime, "file X was changed after the folder was made");
  const rowOf = async (reader: Ctx): Promise<number | undefined> =>
    (await handlers["files.list"](reader, { folder: personalId })).folders.find((f) => f.name === "Shared plans")
      ?.updatedAt;
  // the owner sees X: the folder says when X changed
  assert.equal(await rowOf(ctx), xTime);
  // a member who may see the folder but not X: the folder's own time, never X's
  const member: Ctx = {
    ...ctx,
    principal: { kind: "person", id: "per_member" },
    authorize: (_action, resource) =>
      resource.id === x.file.fileId
        ? { effect: "deny", reason: "test", decisionId: "dec_deny" }
        : { effect: "allow", reason: "test", decisionId: "dec_allow" },
  };
  assert.equal(await rowOf(member), folderTime, "X's change time is not told to a reader who cannot see X");
});

test("a file in the Trash opens only for somebody who may edit it, whether it or its folder was trashed", async () => {
  const { ctx } = open();
  await handlers["files.tree"](ctx, {});
  const roots = await handlers["files.tree"](ctx, {});
  const personalId = idOf(roots.roots.find((r) => r.key === "personal")?.folderId, "personal");
  const folder = await handlers["files.folder.create"](ctx, { parentId: personalId, name: "Shared" });
  const alone = await handlers["files.create"](ctx, { folderId: personalId, name: "alone.md", content: { text: "secret one" } });
  const inside = await handlers["files.create"](ctx, {
    folderId: folder.folder.folderId,
    name: "inside.md",
    content: { text: "secret two" },
  });
  const viewer: Ctx = {
    ...ctx,
    principal: { kind: "person", id: "per_guest" },
    authorize: (action) =>
      action.level === "view"
        ? { effect: "allow", reason: "test", decisionId: "dec_allow" }
        : { effect: "deny", reason: "test", decisionId: "dec_deny" },
  };
  const ids = [alone.file.fileId, inside.file.fileId];
  for (const fileId of ids) await handlers["files.read"](viewer, { fileId }); // open while it is not in the Trash

  await handlers["files.delete"](ctx, { fileId: alone.file.fileId });
  await handlers["files.folder.delete"](ctx, { folderId: folder.folder.folderId });
  for (const fileId of ids) {
    await expectCode("validation.not_found", () => handlers["files.read"](viewer, { fileId }));
    await handlers["files.get"](viewer, { fileId }); // name and size stay, as in the Trash list
    await expectCode("validation.not_found", () => handlers["files.versions"](viewer, { fileId }));
    await expectCode("validation.not_found", () => handlers["files.diff"](viewer, { fileId }));
    // the server's own upkeep holds no grant, and is what puts an agent's own file back out of the Trash
    await handlers["files.read"]({ ...viewer, principal: { kind: "service", id: "svc_host" } }, { fileId });
    // who may bring it back still opens it, to decide whether to
    assert.match(String((await handlers["files.read"](ctx, { fileId })).text), /^secret/);
    await handlers["files.get"](ctx, { fileId });
    await handlers["files.versions"](ctx, { fileId });
  }
});
