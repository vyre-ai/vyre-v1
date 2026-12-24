// Where an agent files a new thing (step 7, "one place for all files"): in a chat that belongs to a project, or has its own work folder, a new file with no folder named goes there.
// Outside one it is the person\x27s own files, as before. A person who says "my files" still gets their own files.
import test from "node:test";
import assert from "node:assert/strict";
import { placeInput } from "../src/tools/place.ts";
import type { Run } from "../src/tools/place.ts";
import { chatFolder } from "../src/tools/home.ts";

/** A small tree: the person\x27s files, and Projects/Acme with one folder inside. */
const PATHS: Record<string, string> = { fld_me: "Personal", fld_acme: "Projects/Acme", fld_drafts: "Projects/Acme/Drafts" };
function world(chat: Record<string, unknown>, project: { recordId?: string; folderId?: string | null } = {}) {
  const calls: Array<{ cap: string; input: Record<string, unknown> }> = [];
  const made: Record<string, string> = {};
  const run: Run = async (cap, input) => {
    calls.push({ cap, input });
    if (cap === "threads.get") return { thread: chat };
    if (cap === "projects.for_channel") return project.recordId ? { projectId: "prj_1", recordId: project.recordId } : {};
    if (cap === "projects.files_folder") return { folderId: project.folderId ?? null };
    if (cap === "files.folder.get") return { folder: { folderId: input["folderId"], path: PATHS[String(input["folderId"])] } };
    if (cap === "files.resolve") {
      const id = Object.entries({ ...PATHS, ...made }).find(([, p]) => p === input["path"])?.[0];
      return id ? { kind: "folder", folderId: id } : null;
    }
    if (cap === "files.folder.create") {
      const id = `fld_new${Object.keys(made).length}`;
      made[id] = `${PATHS[String(input["parentId"])] ?? made[String(input["parentId"])]}/${String(input["name"])}`;
      return { folder: { folderId: id } };
    }
    return null;
  };
  return { run, calls, made };
}
const create = async (w: ReturnType<typeof world>, input: Record<string, unknown>, mayMake = true) =>
  (await placeInput("files.create", input, w.run, mayMake, (make) => chatFolder("thr_1", w.run, make))).input as Record<string, unknown>;

test("in a project chat a new file with no folder goes into the project\x27s folder", async () => {
  const w = world({ channelId: "chn_1" }, { recordId: "rec_1", folderId: "fld_acme" });
  assert.equal((await create(w, { name: "plan.md" }))["folderId"], "fld_acme");
});

test("a chat with its own work folder files there", async () => {
  const w = world({ folderId: "fld_drafts" });
  assert.equal((await create(w, { name: "a.md" }))["folderId"], "fld_drafts");
});

test("a side thread files where the chat it hangs from does", async () => {
  const w = world({ folderId: "fld_acme" });
  const run: Run = async (cap, input) => (cap === "threads.get" && input["threadId"] === "thr_side" ? { thread: { parentThreadId: "thr_1" } } : w.run(cap, input));
  assert.equal(await chatFolder("thr_side", run, true), "fld_acme");
});

test("a folder named by the model is made inside the project\x27s folder, or found there", async () => {
  const w = world({ channelId: "chn_1" }, { recordId: "rec_1", folderId: "fld_acme" });
  assert.equal((await create(w, { path: "Drafts/b.md" }))["folderId"], "fld_drafts");
  assert.equal((await create(w, { path: "Research/c.md" }))["folderId"], "fld_new0");
  assert.equal(w.made["fld_new0"], "Projects/Acme/Research");
});

test("\x27my files\x27 still means the person\x27s own files", async () => {
  const w = world({ channelId: "chn_1" }, { recordId: "rec_1", folderId: "fld_acme" });
  assert.equal((await create(w, { name: "a.md", folder: "my files" }))["folderId"], "fld_me");
});

test("a full path to a project folder is used as written", async () => {
  const w = world({});
  assert.equal((await create(w, { path: "Projects/Acme/Drafts/d.md" }))["folderId"], "fld_drafts");
});

test("a chat in no project files in the person\x27s own files", async () => {
  const w = world({ channelId: "chn_9" });
  assert.equal((await create(w, { name: "a.md" }))["folderId"], "fld_me");
});

test("a call waiting for a yes makes nothing, not even the project\x27s folder", async () => {
  const w = world({ channelId: "chn_1" }, { recordId: "rec_1", folderId: null });
  assert.equal((await create(w, { name: "a.md" }, false))["folderId"], "fld_me");
  assert.deepEqual(w.calls.filter((c) => c.cap === "projects.files_folder").map((c) => c.input["create"]), [false]);
});

const projectChat = () => world({ channelId: "chn_1" }, { recordId: "rec_1", folderId: "fld_acme" });

test("the project's own full path, with a folder that is not there yet, makes only the missing part", async () => {
  const w = projectChat();
  await create(w, { path: "Projects/Acme/Research/notes.md" });
  assert.deepEqual(Object.values(w.made), ["Projects/Acme/Research"]);
  await create(w, { path: "projects/acme/Drafts/n.md" });
  assert.deepEqual(Object.values(w.made), ["Projects/Acme/Research"]);
});

test("the project's own name means the project's folder", async () => {
  const w = projectChat();
  assert.equal((await create(w, { name: "x.md", folder: "Acme" }))["folderId"], "fld_acme");
  assert.equal((await create(w, { path: "acme/Drafts/y.md" }))["folderId"], "fld_drafts");
  assert.deepEqual(w.made, {});
});

test("a path to another project is never rebuilt inside this one, or in the person's own files", async () => {
  for (const w of [projectChat(), world({})]) {
    const out = await placeInput("files.create", { path: "Projects/Other/Plans/z.md" }, w.run, true, (make) => chatFolder("thr_1", w.run, make));
    assert.match(out.said ?? "", /no project folder Other/);
    assert.deepEqual(w.made, {});
  }
});
