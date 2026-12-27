// The set-up pages an agent wrote keep their earlier versions for the person the new agent belongs to: an earlier page can hold words the current one no longer does.
// @reads /modules/files/migrations/0001_files_tree.sql
// @reads /generated/modules/files/schema.sql

import test from "node:test";
import assert from "node:assert/strict";
import { VyreErr } from "../../../packages/contracts/src/errors.ts";
import { handlers } from "../impl.ts";
import { open } from "../fixtures/lists-world.ts";

type Who = { owner: boolean; wroteFirst: "agent" | "person" | "another person"; savedLast?: boolean; teammate?: boolean; unknown?: boolean };

async function world(who: Who) {
  const w = open();
  const me = w.ctx.principal.id;
  const personal = (await handlers["files.tree"](w.ctx, {})).roots.find((r) => r.key === "personal")!.folderId!;
  const home = (await handlers["files.folder.create"](w.ctx, { parentId: personal, name: "Ember" })).folder.folderId;
  w.db.run("UPDATE files_folder SET system_key = ? WHERE id = ?", "agent:agt_1", home);
  const real = w.ctx.call!;
  w.ctx.call = (name, input) => {
    const asked: string = name;
    if (asked === "agents.get") {
      if (who.unknown === true) return Promise.reject(new Error("no answer"));
      return Promise.resolve({ agent: { ownerId: who.owner ? me : "usr_other", ...(who.teammate === true ? { teammateOf: "prj_1" } : {}) } });
    }
    if (asked === "agents.config.may_save") return Promise.resolve({ allowed: true });
    return real(name, input);
  };
  const page = async (name: string) => {
    const fileId = (await handlers["files.create"](w.ctx, { folderId: home, name, content: { text: "the job words" } })).file.fileId;
    await handlers["files.write"](w.ctx, { fileId, content: { text: "plain" }, baseVersion: 1 });
    const rows = w.db.all("SELECT * FROM files_file_version WHERE file_id = ?", fileId) as Array<{ id: string; n: number }>;
    const old = rows.find((r) => r.n === 1)!.id;
    if (who.wroteFirst === "agent") w.db.run("UPDATE files_file_version SET actor = ? WHERE id = ?", "agt_lead", old);
    if (who.wroteFirst === "another person") w.db.run("UPDATE files_file_version SET actor = ? WHERE id = ?", "usr_gone", old);
    if (who.savedLast === false) w.db.run("UPDATE files_file SET updated_by = ? WHERE id = ?", "usr_other", fileId);
    return { fileId, old };
  };
  return { w, pages: [await page("AGENT.md"), await page("agent.toml")], note: await page("note.md") };
}

const code = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (e) {
    return e instanceof VyreErr ? e.error.code : String(e);
  }
  return "none";
};

const readOld = async (w: ReturnType<typeof open>, p: { fileId: string; old: string }): Promise<string | undefined> =>
  (await handlers["files.read"](w.ctx, { fileId: p.fileId, versionId: p.old, as: "text" })).text;

test("somebody else can not list, read, compare or restore the first page an agent wrote", async () => {
  const { w, pages } = await world({ owner: false, wroteFirst: "agent", savedLast: false });
  for (const p of pages) {
    assert.deepEqual((await handlers["files.versions"](w.ctx, { fileId: p.fileId })).versions.map((v) => v.n), [2]);
    for (const run of [
      () => handlers["files.read"](w.ctx, { fileId: p.fileId, versionId: p.old, as: "text" }),
      () => handlers["files.viewer_data"](w.ctx, { fileId: p.fileId, versionId: p.old }),
      () => handlers["files.diff"](w.ctx, { fileId: p.fileId, from: p.old }),
      () => handlers["files.restore_version"](w.ctx, { fileId: p.fileId, versionId: p.old }),
    ])
      assert.equal(await code(run), "validation.not_found");
    assert.equal((await handlers["files.read"](w.ctx, { fileId: p.fileId, as: "text" })).text, "plain");
  }
});

test("the agent's own person reads it", async () => {
  const { w, pages } = await world({ owner: true, wroteFirst: "agent", savedLast: false });
  assert.equal(await readOld(w, pages[0]!), "the job words");
});

test("who just saved the page gets the one before, so Undo works", async () => {
  const { w, pages } = await world({ owner: false, wroteFirst: "agent" });
  assert.equal(await readOld(w, pages[0]!), "the job words");
});

test("a page a person wrote, and any other file, keep their history for everyone who reads them", async () => {
  const made = await world({ owner: false, wroteFirst: "person", savedLast: false });
  assert.equal(await readOld(made.w, made.pages[0]!), "the job words");
  const other = await world({ owner: false, wroteFirst: "agent", savedLast: false });
  assert.equal(await readOld(other.w, other.note), "the job words");
});

test("a teammate's first page opens for the person who wrote it, and not for the one it was handed to", async () => {
  const mine = await world({ owner: true, wroteFirst: "person", savedLast: false, teammate: true });
  assert.equal(await readOld(mine.w, mine.pages[0]!), "the job words");
  for (const wroteFirst of ["another person", "agent"] as const)
    for (const owner of [true, false]) {
      const { w, pages } = await world({ owner, wroteFirst, savedLast: false, teammate: true });
      for (const p of pages) assert.equal(await code(() => readOld(w, p)), "validation.not_found", `${wroteFirst}, owner ${owner}`);
    }
});

test("when it can not be looked up whose agent it is, the earlier page stays shut", async () => {
  const { w, pages } = await world({ owner: true, wroteFirst: "agent", savedLast: false, unknown: true });
  assert.equal(await code(() => readOld(w, pages[0]!)), "validation.not_found");
});

test("Undo gives back the one before and nothing older", async () => {
  const { w, pages } = await world({ owner: false, wroteFirst: "agent" });
  const p = pages[0]!;
  await handlers["files.write"](w.ctx, { fileId: p.fileId, content: { text: "plain again" }, baseVersion: 2 });
  assert.equal(await code(() => readOld(w, p)), "validation.not_found");
  assert.deepEqual((await handlers["files.versions"](w.ctx, { fileId: p.fileId })).versions.map((v) => v.n).sort(), [2, 3]);
});

test("an agent is never let through, also not the one that wrote the page or saved it last", async () => {
  for (const teammate of [true, false]) {
    const { w, pages } = await world({ owner: false, wroteFirst: "agent", teammate });
    w.db.run("UPDATE files_file SET updated_by = ? WHERE id = ?", "agt_lead", pages[0]!.fileId);
    const asAgent = { ...w, ctx: { ...w.ctx, principal: { kind: "agent" as const, id: "agt_lead" } } };
    assert.equal(await code(() => readOld(asAgent, pages[0]!)), "validation.not_found", `teammate ${teammate}`);
  }
});
