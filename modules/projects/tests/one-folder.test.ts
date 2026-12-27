// One project, one folder: nobody makes a second folder while a project is being made, and projects that got two are put right at the start without losing a file.
import test from "node:test";
import assert from "node:assert/strict";
import { DANA, harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";
import { mkProject } from "../fixtures/seed.ts";
import { adoptRecord, backfill, onRecordEvent } from "../handlers/folders.ts";

const created = (h: Harness, recordId: string) =>
  onRecordEvent(h.ctx, { name: "record.created", payload: { recordId, type: "project", fields: {} }, actor: DANA });
const linked = (h: Harness, recordId: string) => h.world.records.get(recordId)!.fields["folder"];

/** The follow-up job hears of the record before records.create has answered, as on the server. */
function early(h: Harness, job: (recordId: string) => Promise<unknown>): Promise<unknown>[] {
  const make = h.world.handlers["records.create"]!;
  const jobs: Promise<unknown>[] = [];
  h.world.handlers["records.create"] = (i, o) => {
    const out = make(i, o) as { record: { id: string } };
    jobs.push(job(out.record.id));
    return out;
  };
  return jobs;
}

test("a project that is being made gets one folder, also when the follow-up job sees its page first", async () => {
  const h = harness();
  const jobs = early(h, (id) => created(h, id));
  const made = await mkProject(h, { title: "Shut" });
  await Promise.all(jobs);
  assert.equal(h.only("files.folder.create").length, 1);
  assert.equal(linked(h, made.recordId), made.folderId);
});

test("the sweep does not take over a project that is being made", async () => {
  const h = harness();
  const jobs = early(h, (id) => adoptRecord(h.ctx, "project", id));
  const made = await mkProject(h, { title: "Shut" });
  await Promise.all(jobs);
  assert.equal(h.only("files.folder.create").length, 1);
  assert.equal(h.rows("SELECT * FROM projects_project").length, 1);
  assert.equal(linked(h, made.recordId), made.folderId);
});

test("the sweep and the follow-up job at the same page make one folder", async () => {
  const h = harness();
  const id = h.world.next("rec");
  h.world.records.set(id, { id, type: "project", fields: { title: "Page" } });
  await Promise.all([created(h, id), adoptRecord(h.ctx, "project", id)]);
  assert.equal(h.only("files.folder.create").length, 1);
});

test("another page still gets its folder while a project is being made", async () => {
  const h = harness();
  const other = h.world.next("rec");
  h.world.records.set(other, { id: other, type: "project", fields: { title: "Page" } });
  const jobs = early(h, () => created(h, other));
  await mkProject(h, { title: "Shut" });
  await Promise.all(jobs);
  assert.ok(linked(h, other));
});

test("a project that could not be made leaves nothing behind that keeps its page from a folder", async () => {
  const h = harness();
  h.world.down.add("records.create");
  await assert.rejects(mkProject(h, { title: "Shut" }));
  h.world.down.delete("records.create");
  h.world.down.add("channels.create");
  await assert.rejects(mkProject(h, { title: "Half" }));
  h.world.down.delete("channels.create");
  const [page] = [...h.world.records.values()];
  await created(h, page!.id);
  assert.ok(linked(h, page!.id));
});

/** A project with a second folder that its page names, with files in both. */
async function two(h: Harness) {
  const made = await mkProject(h, { title: "Shut" });
  const second = h.world.next("fld");
  h.world.folders.set(second, { folderId: second, parentId: h.world.root.folderId, name: "Shut 2" });
  h.world.records.get(made.recordId)!.fields["folder"] = second;
  h.db.run("CREATE TABLE IF NOT EXISTS projects_record_files (record_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL)");
  h.db.run("INSERT OR REPLACE INTO projects_record_files (record_id, folder_id) VALUES (?, ?)", made.recordId, second);
  const files = new Map<string, { fileId: string; name: string; folderId: string }>();
  const put = (fileId: string, name: string, folderId: string) => files.set(fileId, { fileId, name, folderId });
  const taken = (f: { fileId: string }, name: string, folderId: string) =>
    [...files.values()].some((x) => x.fileId !== f.fileId && x.folderId === folderId && x.name === name);
  const refuse = (code: string): never => {
    throw Object.assign(new Error(code), { error: { code, message: code } });
  };
  // as on the server: the list leaves out what the caller may not open, and says nothing about it
  h.world.handlers["files.list"] = () => ({ files: [], folders: [] });
  h.world.handlers["host.hook.call.files.lies_in"] = ({ input }) => ({
    files: [...files.values()].filter((f) => f.folderId === input.folderId).map((f) => ({ id: f.fileId, name: f.name })),
    folders: [...h.world.folders.values()].filter((f) => f.parentId === input.folderId && !f.deleted).map((f) => ({ id: f.folderId, name: f.name })),
    above: [h.world.root.folderId],
  });
  h.world.handlers["files.move"] = (i) => {
    const f = files.get(i.fileId)!;
    const name = i.name ?? f.name;
    if (taken(f, name, i.toFolderId)) refuse("validation.duplicate");
    Object.assign(f, { name, folderId: i.toFolderId });
    return { file: f };
  };
  h.world.handlers["files.folder.move"] = (i) => {
    const f = h.world.folders.get(i.folderId)!;
    if ([...h.world.folders.values()].some((o) => o !== f && o.parentId === i.toParentId && o.name === f.name)) refuse("validation.duplicate");
    f.parentId = i.toParentId;
    return { folder: f };
  };
  return { made, second, files, put };
}

test("a project with two folders is put right: its page names its own folder, and every file is in it", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_own", "Plan.pdf", t.made.folderId);
  for (const [id, name] of [["fil_a", "Plan.pdf"], ["fil_b", "b.csv"], ["fil_c", "c.csv"]] as const) t.put(id, name, t.second);
  h.world.folders.set("fld_sub", { folderId: "fld_sub", parentId: t.second, name: "Letters" });
  t.put("fil_in", "in.txt", "fld_sub");
  await backfill(h.ctx);
  assert.equal(linked(h, t.made.recordId), t.made.folderId);
  assert.equal((h.only("records.update").at(-1)!.input as { quiet?: boolean }).quiet, true, "nobody's automation starts for it");
  for (const id of ["fil_own", "fil_a", "fil_b", "fil_c"]) assert.equal(t.files.get(id)!.folderId, t.made.folderId);
  assert.equal(t.files.get("fil_own")!.name, "Plan.pdf");
  assert.equal(t.files.get("fil_a")!.name, "Plan 2.pdf");
  assert.equal(h.world.folders.get("fld_sub")!.parentId, t.made.folderId);
  assert.equal(h.world.folders.get(t.second)!.parentId, t.made.folderId, "the empty one is out of the way, and not deleted");
  assert.equal(h.only("files.folder.delete").length, 0);
  h.clear();
  await backfill(h.ctx);
  assert.equal(h.only("files.folder.move").length + h.only("host.hook.call.files.lies_in").length, 0, "done once");
});

test("a file that comes in during the repair is not left behind: the next start takes it over", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  const move = h.world.handlers["files.move"]!;
  h.world.handlers["files.move"] = (i, o) => {
    if (!t.files.has("fil_late")) t.put("fil_late", "late.pdf", t.second);
    return move(i, o);
  };
  await backfill(h.ctx);
  await backfill(h.ctx);
  assert.equal(t.files.get("fil_late")!.folderId, t.made.folderId);
});

test("a second folder somebody closed keeps its files to itself", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  h.world.closed.add(t.second);
  await backfill(h.ctx);
  assert.equal(linked(h, t.made.recordId), t.made.folderId);
  assert.equal(t.files.get("fil_a")!.folderId, t.second);
  assert.equal(h.world.folders.get(t.second)!.parentId, t.made.folderId);
});

test("nothing moves into a folder that somebody who cannot open the project can open, until that share is gone", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  const own = { type: "folder", id: t.made.folderId };
  await h.ctx.call!("access.share", { resource: own, subject: { kind: "person", id: "usr_outside" }, level: "view" });
  h.world.noMove.add(`usr_outside:${t.made.recordId}`);
  await backfill(h.ctx);
  assert.equal(t.files.get("fil_a")!.folderId, t.second);
  assert.equal(linked(h, t.made.recordId), t.second, "the page still leads to where its files are");
  h.world.noMove.clear();
  await backfill(h.ctx);
  assert.equal(t.files.get("fil_a")!.folderId, t.made.folderId);
});

test("a file that cannot move now is tried again at the next start, and a folder in the Trash stays there", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  h.world.down.add("files.move");
  await backfill(h.ctx);
  assert.equal(linked(h, t.made.recordId), t.made.folderId, "new files already go to the right place");
  h.world.down.delete("files.move");
  await backfill(h.ctx);
  assert.equal(t.files.get("fil_a")!.folderId, t.made.folderId);

  const k = harness();
  const u = await two(k);
  k.world.folders.get(u.second)!.deleted = true;
  const get = k.world.handlers["files.folder.get"]!;
  k.world.handlers["files.folder.get"] = (i) => {
    const { folder } = get(i) as { folder: { deleted?: boolean } };
    return { folder: { ...folder, ...(folder.deleted ? { deletedAt: 1 } : {}) } };
  };
  await backfill(k.ctx);
  assert.equal(linked(k, u.made.recordId), u.made.folderId);
  assert.equal(k.world.folders.get(u.second)!.parentId, k.world.root.folderId);
  k.clear();
  await backfill(k.ctx);
  assert.equal(k.only("files.folder.get").length, 0, "done once");
});

/** Both folders are as they were, and the page still leads to where its files are. */
function untouched(h: Harness, t: Awaited<ReturnType<typeof two>>, why: string): void {
  assert.equal(t.files.get("fil_a")!.folderId, t.second, why);
  assert.equal(h.world.folders.get(t.second)!.parentId, h.world.root.folderId, why);
  assert.equal(linked(h, t.made.recordId), t.second, why);
}

for (const [call, what] of [["sites", "a web page"], ["mounts", "a connected cloud folder"], ["git", "a code repository"]] as const)
  for (const closed of [false, true])
    test(`nothing moves while ${what} uses one of the two folders or one above them${closed ? ", also when somebody closed the second" : ""}`, async () => {
      const h = harness();
      const t = await two(h);
      t.put("fil_a", "a.pdf", t.second);
      if (closed) h.world.closed.add(t.second);
      const name = `host.hook.call.${call}.uses_folders`;
      for (const used of [t.made.folderId, t.second, h.world.root.folderId]) {
        h.world.handlers[name] = ({ input }) => ({ uses: input.folderIds.includes(used) });
        await backfill(h.ctx);
        untouched(h, t, used);
      }
      h.world.handlers[name] = () => {
        throw new Error("no answer");
      };
      await backfill(h.ctx);
      untouched(h, t, "no answer is not a no");
      h.world.handlers[name] = () => ({ uses: false });
      await backfill(h.ctx);
      assert.equal(linked(h, t.made.recordId), t.made.folderId);
    });

test("nobody the second folder was shared with loses its files: both stay until everybody can open the project's own folder", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  const share = (id: string, subject: { kind: string; id: string }) => h.ctx.call!("access.share", { resource: { type: "folder", id }, subject, level: "view" });
  await share(t.second, { kind: "person", id: "usr_max" });
  h.world.noMove.add(`usr_max:${t.made.folderId}`);
  await backfill(h.ctx);
  untouched(h, t, "a person");
  h.world.noMove.clear();
  const group = { kind: "group", id: "grp_sales" };
  await share(t.second, group);
  await backfill(h.ctx);
  untouched(h, t, "a group");
  await h.ctx.call!("access.share", { resource: { type: "record", id: t.made.recordId }, subject: group, level: "view" });
  await backfill(h.ctx);
  assert.equal(t.files.get("fil_a")!.folderId, t.made.folderId);
});

test("a second folder that keeps somebody out is left alone", async () => {
  const h = harness();
  const t = await two(h);
  t.put("fil_a", "a.pdf", t.second);
  const list = h.world.handlers["access.grants.list"]!;
  h.world.handlers["access.grants.list"] = (i, o) =>
    i.resource.id === t.second
      ? { grants: [{ id: "g", subject: { kind: "person", id: DANA }, level: "view", conditions: { narrower: { only: [DANA] } } }] }
      : list(i, o);
  await backfill(h.ctx);
  untouched(h, t, "kept out");
});

test("a second folder that is deleted for good does not keep the page from its own folder", async () => {
  const h = harness();
  const t = await two(h);
  h.world.folders.delete(t.second);
  for (const name of ["access.shares_of", "access.grants.list"]) {
    const answer = h.world.handlers[name]!;
    h.world.handlers[name] = (i, o) => {
      if (i.resource.id === t.second) throw Object.assign(new Error("gone"), { error: { code: "validation.not_found", message: "gone" } });
      return answer(i, o);
    };
  }
  await backfill(h.ctx);
  assert.equal(linked(h, t.made.recordId), t.made.folderId);
  h.clear();
  await backfill(h.ctx);
  assert.equal(h.only("files.folder.get").length, 0, "done once");
});
