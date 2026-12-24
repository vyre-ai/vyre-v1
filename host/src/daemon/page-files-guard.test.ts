import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import files from "../../../manifests/files.ts";
import type { CtxSeed } from "../invoke.ts";
import { changesWords, createPageFilesGuard, PLACES } from "./page-files-guard.ts";

// fld_shared is behind a page Tess can read, fld_own behind one only its owner can, fld_draft is a plain folder
function world(o: { marked?: boolean; made?: string[] } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE files_folder (id TEXT PRIMARY KEY, parent_id TEXT);
    CREATE TABLE files_file (id TEXT PRIMARY KEY, folder_id TEXT);
    CREATE TABLE files_changeset (id TEXT PRIMARY KEY, folder_id TEXT, thread_id TEXT);
    CREATE TABLE files_changeset_file (changeset_id TEXT, folder_id TEXT);
    CREATE TABLE gate_holds (state TEXT, cap_name TEXT, input TEXT);
    CREATE TABLE sites_site (id TEXT, name TEXT, kind TEXT, owner TEXT, target_folder TEXT, deleted_at INTEGER);
    INSERT INTO files_folder VALUES ('fld_shared', NULL), ('fld_deep', 'fld_shared'), ('fld_own', NULL), ('fld_draft', NULL), ('fld_repo', NULL), ('fld_src', 'fld_repo'), ('fld_web', 'fld_src');
    INSERT INTO files_file VALUES ('fil_page', 'fld_shared'), ('fil_own', 'fld_own'), ('fil_draft', 'fld_draft');
    INSERT INTO files_changeset VALUES ('chg_page', 'fld_shared', 'thr_staged');
    INSERT INTO sites_site VALUES ('sit_shared', 'Trip', 'artifact', 'usr_me', 'fld_shared', NULL), ('sit_own', 'Mine', 'artifact', 'usr_me', 'fld_own', NULL);`);
  const guard = createPageFilesGuard({
    db: { all: (sql, ...a) => db.prepare(sql).all(...(a as never[])) },
    readOutside: () => o.marked ?? true,
    madeOutside: (ids) => ids.some((i) => o.made?.includes(i)),
    read: async (_person, cap, input) => {
      if (cap === "sites.get") {
        const siteId = (input as { siteId: string }).siteId;
        return { site: { siteId, name: "Trip", access: "private" } };
      }
      const id = (input as { resource: { id: string } }).resource.id;
      return { shares: id === "sit_shared" ? [{ grant: { subject: { kind: "person", id: "usr_tess" } } }] : [] };
    },
  });
  const ask = (cap: string, input: object, seed: Partial<CtxSeed> = {}) =>
    guard.check({
      cap,
      input,
      seed: { space: "spc_x", principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_me", thread: "thr_1", ...seed },
    });
  return { db, ask };
}

const WAYS: [string, object][] = [
  ["files.write", { fileId: "fil_page" }],
  ["files.save", { fileId: "fil_page" }],
  ["files.rename", { fileId: "fil_page", name: "index.html" }],
  ["files.restore", { fileId: "fil_page" }],
  ["files.restore_version", { fileId: "fil_page", versionId: "ver_1" }],
  ["files.create", { folderId: "fld_deep", name: "a.html" }],
  ["files.create_many", { folderId: "fld_shared", files: [] }],
  ["files.copy", { fileId: "fil_draft", toFolderId: "fld_shared" }],
  ["files.copy", { fileId: "fil_page" }],
  ["files.move", { fileId: "fil_draft", toFolderId: "fld_shared" }],
  ["files.folder.move", { folderId: "fld_draft", toParentId: "fld_shared" }],
  ["sheets.update_row", { fileId: "fil_page" }],
  ["changesets.approve", { changesetId: "chg_page" }],
];

test("every way to change a file behind a shared page is turned down after outside words, and points to publishing", async () => {
  const w = world();
  for (const [cap, input] of WAYS) assert.match((await w.ask(cap, input)) ?? "", /“Trip”.*artifact_publish/, cap);
});

test("it stays quiet without outside words, for a page only its owner sees, for a plain folder, and for a person", async () => {
  const clean = world({ marked: false });
  for (const [cap, input] of WAYS) assert.equal(await clean.ask(cap, input), null, cap);
  const w = world();
  assert.equal(await w.ask("files.write", { fileId: "fil_own" }), null);
  assert.equal(await w.ask("files.write", { fileId: "fil_draft" }), null);
  assert.equal(await w.ask("files.copy", { fileId: "fil_page", toFolderId: "fld_draft" }), null, "taking a copy away");
  assert.equal(await w.ask("files.write", { fileId: "fil_page" }, { principal: { kind: "person", id: "usr_me" } }), null);
});

test("a file made from outside words can not be brought in from a clean chat; a call with no chat counts as marked", async () => {
  const w = world({ marked: false, made: ["fil_draft"] });
  assert.notEqual(await w.ask("files.copy", { fileId: "fil_draft", toFolderId: "fld_shared" }), null);
  assert.notEqual(await w.ask("files.write", { fileId: "fil_page" }, { thread: undefined }), null);
});

test("from a clean chat, whatever brings content in is asked where the content comes from", async () => {
  const w = world({ marked: false, made: ["fil_page", "fil_draft", "blb_mail", "thr_staged", "fld_deep"] });
  const brings: [string, object][] = [
    ["files.restore", { fileId: "fil_page" }],
    ["files.restore", { fileId: "fil_draft", toFolderId: "fld_shared" }],
    ["files.folder.restore", { folderId: "fld_deep" }],
    ["files.restore_version", { fileId: "fil_page", versionId: "ver_1" }],
    ["files.rename", { fileId: "fil_page", name: "index.html" }],
    ["files.create", { folderId: "fld_shared", name: "a.html", content: { blobId: "blb_mail" } }],
    ["files.create_many", { folderId: "fld_shared", files: [{ name: "a.html", content: { blobId: "blb_mail" } }] }],
    ["files.write", { fileId: "fil_page", content: { blobId: "blb_mail" } }],
    ["changesets.approve", { changesetId: "chg_page" }],
  ];
  for (const [cap, input] of brings) assert.match((await w.ask(cap, input)) ?? "", /which others can see/, `${cap} ${JSON.stringify(input)}`);
  // words of its own, into the same places
  assert.equal(await w.ask("files.write", { fileId: "fil_page", content: { text: "x" } }), null);
  assert.equal(await w.ask("files.create", { folderId: "fld_deep", name: "a.html", content: { text: "x" } }), null);
  assert.equal(await w.ask("files.restore", { fileId: "fil_page", toFolderId: "fld_draft" }), null, "restored to a plain folder");
});

test("what another action saves for a stranger, and what Git brings in, count from any chat", async () => {
  const w = world({ marked: false });
  assert.notEqual(await w.ask("files.create", { folderId: "fld_shared", name: "a.html" }, { outside: "mail.attachment.save" }), null);
  for (const cap of ["git.pull", "git.sync", "git.branch"]) {
    assert.notEqual(await w.ask(cap, { folderId: "fld_shared" }), null, cap);
    assert.equal(await w.ask(cap, { folderId: "fld_draft" }), null, cap);
  }
  assert.notEqual(await w.ask("mounts.add", { into: "fld_shared" }), null);
  assert.equal(await w.ask("mounts.add", { into: "fld_draft" }), null);
  for (const cap of ["mounts.restore", "mounts.resolve"]) assert.notEqual(await w.ask(cap, { fileId: "fil_page" }), null, cap);
  assert.equal(await w.ask("git.push", { folderId: "fld_shared" }), null);
});

test("a file another part makes counts by what it was made from, and as marked when that part does not say", async () => {
  const w = world({ marked: false, made: ["fil_offer"] });
  const make = (seed: Partial<CtxSeed>) => w.ask("files.create", { folderId: "fld_shared", name: "offer.pdf", content: { base64: "eA==" } }, seed);
  assert.match((await make({ callerModule: "documents", madeFrom: ["fil_offer"] })) ?? "", /which others can see/);
  assert.equal(await make({ callerModule: "documents", madeFrom: ["fil_own"] }), null);
  assert.match((await make({ callerModule: "zoom" })) ?? "", /which others can see/);
  assert.equal(await make({ callerModule: "files" }), null, "Files itself, which was asked already");
});

test("a step of an automation counts as an agent's, unless a person wrote and started it", async () => {
  // nothing here is marked: a step runs in its person's name, and what its run has read cannot be known
  const w = world({ marked: false });
  const by = (step: object | undefined): Partial<CtxSeed> => ({
    principal: { kind: "person", id: "usr_me" },
    actingFor: undefined,
    thread: undefined,
    ...(step ? { step: { automationId: "aut_1", nodeId: "put", defHash: "h", ...step } } : {}),
  });
  for (const [cap, input] of WAYS) {
    assert.match((await w.ask(cap, input, by({}))) ?? "", /“Trip”.*automation/, cap);
    assert.equal(await w.ask(cap, input, by({ byPerson: true })), null, `${cap}, a person's own automation`);
    assert.equal(await w.ask(cap, input, by(undefined)), null, `${cap}, a person's own press`);
  }
  assert.equal(await w.ask("files.write", { fileId: "fil_own" }, by({})), null, "a page only its owner sees");
  assert.equal(await w.ask("files.write", { fileId: "fil_draft" }, by({})), null, "a plain folder");
  const service = { ...by({}), principal: { kind: "service" as const, id: "svc_aut_1" } };
  assert.match((await w.ask("files.write", { fileId: "fil_page" }, service)) ?? "", /behind a page/);
});

test("a step of an agent's automation does not take a file away from behind a shared page; an agent in a chat still may", async () => {
  const w = world();
  w.db.exec("INSERT INTO files_folder VALUES ('fld_above', NULL); UPDATE files_folder SET parent_id = 'fld_above' WHERE id = 'fld_shared'");
  const step = (more: object = {}): Partial<CtxSeed> => ({
    principal: { kind: "person", id: "usr_me" },
    actingFor: undefined,
    thread: undefined,
    step: { automationId: "aut_1", nodeId: "out", defHash: "h", ...more } as CtxSeed["step"],
  });
  const away: [string, object][] = [
    ["files.move", { fileId: "fil_page", toFolderId: "fld_draft" }],
    ["files.folder.move", { folderId: "fld_deep", toParentId: "fld_draft" }],
    ["files.folder.move", { folderId: "fld_deep" }],
    ["files.folder.move", { folderId: "fld_above", toParentId: "fld_draft" }],
    ["files.delete", { fileId: "fil_page" }],
    ["files.purge", { fileId: "fil_page" }],
    ["files.folder.delete", { folderId: "fld_deep" }],
    ["files.folder.delete", { folderId: "fld_above" }],
    ["files.folder.purge", { folderId: "fld_above" }],
  ];
  for (const [cap, input] of away) {
    const what = `${cap} ${JSON.stringify(input)}`;
    assert.match((await w.ask(cap, input, step())) ?? "", /“Trip”.*automation/, what);
    assert.equal(await w.ask(cap, input, step({ byPerson: true })), null, `${what}, a person's own automation`);
  }
  assert.equal(await w.ask("files.move", { fileId: "fil_page", toFolderId: "fld_draft" }), null, "an agent in a chat");
  assert.equal(await w.ask("files.delete", { fileId: "fil_page" }), null, "an agent in a chat");
  assert.equal(await w.ask("files.delete", { fileId: "fil_draft" }, step()), null, "a plain file");
  assert.equal(await w.ask("files.copy", { fileId: "fil_page", toFolderId: "fld_draft" }, step()), null, "a copy leaves the page as it is");
});

test("a step of an automation nobody kept the writers of is stopped too, and the person reads what to do about it", async () => {
  const w = world();
  const step = (more: object): Partial<CtxSeed> => ({
    principal: { kind: "person", id: "usr_me" },
    actingFor: undefined,
    thread: undefined,
    step: { automationId: "aut_1", nodeId: "out", defHash: "h", ...more } as CtxSeed["step"],
  });
  const said = (await w.ask("files.write", { fileId: "fil_page" }, step({ unkept: true }))) ?? "";
  assert.match(said, /“Trip”.*press “These steps are mine”/);
  assert.doesNotMatch(said, /an agent wrote/);
  assert.match((await w.ask("files.write", { fileId: "fil_page" }, step({}))) ?? "", /an agent wrote part of this automation/);
});

test("somebody else's page is protected without telling its name", async () => {
  const w = world();
  w.db.exec("UPDATE sites_site SET owner = 'usr_tess' WHERE id = 'sit_shared'");
  const said = (await w.ask("files.write", { fileId: "fil_page" })) ?? "";
  assert.match(said, /behind a page/);
  assert.doesNotMatch(said, /Trip/);
});

test("what rewrites a whole folder counts for every page inside it, a plain file beside such a page does not", async () => {
  const w = world({ marked: false, made: ["fld_repo", "thr_staged"] });
  w.db.exec(`UPDATE sites_site SET target_folder = 'fld_web' WHERE id = 'sit_shared';
    INSERT INTO files_changeset VALUES ('chg_web', 'fld_repo', 'thr_staged'), ('chg_beside', 'fld_repo', 'thr_staged');
    INSERT INTO files_changeset_file VALUES ('chg_web', 'fld_web'), ('chg_beside', 'fld_src')`);
  for (const cap of ["git.pull", "git.sync", "git.branch", "files.folder.restore"])
    assert.match((await w.ask(cap, { folderId: "fld_repo" })) ?? "", /which others can see/, cap);
  assert.notEqual(await w.ask("mounts.add", { into: "fld_repo" }), null);
  assert.notEqual(await w.ask("changesets.approve", { changesetId: "chg_web" }), null);
  assert.equal(await w.ask("changesets.approve", { changesetId: "chg_beside" }), null, "changes beside the page");
  assert.equal(await world().ask("files.create", { folderId: "fld_repo", name: "a.html" }), null, "a file beside the page");
  w.db.exec(`UPDATE sites_site SET deleted_at = 1; INSERT INTO gate_holds VALUES ('held', 'sites.update', '{"siteId":"sit_x","folderId":"fld_web"}')`);
  assert.match((await w.ask("git.branch", { folderId: "fld_repo" })) ?? "", /waits for a person's yes/);
});

test("a folder that waits to be published holds still until the answer", async () => {
  const w = world();
  w.db.exec(`INSERT INTO gate_holds VALUES ('held', 'sites.artifact_publish', '{"title":"Trip","folderId":"fld_draft"}')`);
  assert.match((await w.ask("files.write", { fileId: "fil_draft" })) ?? "", /waits for a person's yes/);
  w.db.exec("UPDATE gate_holds SET state = 'denied'");
  assert.equal(await w.ask("files.write", { fileId: "fil_draft" }), null);
});

test("every Files action that changes words names its place in a field the check reads", () => {
  for (const c of files.capabilities) {
    if (c.effects === "read" || !changesWords(c.name)) continue;
    const fields = Object.keys((c.input as { properties?: object }).properties ?? {});
    assert.ok(PLACES.some((p) => fields.includes(p)), `${c.name}: say where it writes, or list it in NO_NEW_WORDS`);
  }
});
