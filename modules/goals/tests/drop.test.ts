// Files dropped into the chat of a goal, and where a goal keeps its folder: with whose rights, and what happens when somebody may not.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, OWNER, labGoal, world } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const refuse = (): never => {
  throw new Error("That does not exist.");
};
const texts = (w: Any, goalId: string): string[] =>
  w.db.all("SELECT text FROM goals_activity WHERE goal_id = ? ORDER BY seq", goalId).map((r: Any) => r.text);
const kept = (w: Any): string[] => w.state.files.map((f: Any) => f.name).sort();
const drop = (w: Any, goal: Any, id: string): Promise<unknown> =>
  w.message({ threadId: goal.threadId, messageId: "msg_drop", author: { kind: "person", id } });

test("a file is kept only when its sender may open it, and the goal says what was left out", async () => {
  // fil_list is the owner's own; Alina writes its number into a message
  const w = world({
    count: 10,
    fakes: { "files.get": (i: Any, who: Any) => (i.fileId === "fil_list" && who.id !== OWNER ? refuse() : { file: {} }) },
  });
  const { goal } = await w.call("goals.create", labGoal());
  await drop(w, goal, ALINA);
  assert.deepEqual(kept(w), ["copy of fil_brief"]);
  const said = texts(w, goal.id).filter((t) => /from the goal chat/.test(t));
  assert.equal(said.length, 2);
  assert.match(said[1]!, /^1 file from the goal chat was left out: the person who sent it may not open it\.$/);
});

test("a colleague's own file, which the goal's owner may not open, is put in the goal's folder by the colleague", async () => {
  const may = { [ALINA]: true };
  const w = world({
    count: 10,
    fakes: {
      "files.copy": (i: Any, who: Any) => {
        if (!may[who.id]) return refuse();
        w.state.files.push({ folderId: i.toFolderId, name: `copy of ${i.fileId}`, text: "" });
        return { file: { fileId: `fil_${i.fileId}` } };
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal());
  await drop(w, goal, ALINA);
  assert.deepEqual(kept(w), ["copy of fil_brief", "copy of fil_list"]);
  assert.equal(texts(w, goal.id).filter((t) => /was left out|were left out/.test(t)).length, 0);
});

test("a file that nobody may put in the goal's folder is left out, and the goal says why", async () => {
  const w = world({ count: 10, fakes: { "files.copy": refuse } });
  const { goal } = await w.call("goals.create", labGoal());
  await drop(w, goal, ALINA);
  assert.deepEqual(kept(w), []);
  const said = texts(w, goal.id).filter((t) => /left out/.test(t));
  assert.equal(said.length, 1);
  assert.match(said[0]!, /^2 files from the goal chat were left out: .*may not add files to the goal's folder/);
});

test("a second file with the same name is left out, and that is the reason the goal gives", async () => {
  const taken = (): never => {
    throw Object.assign(new Error("That name is already in this folder."), { code: "validation.duplicate" });
  };
  const w = world({ count: 10, fakes: { "files.copy": taken } });
  const { goal } = await w.call("goals.create", labGoal());
  await drop(w, goal, ALINA);
  const said = texts(w, goal.id).filter((t) => /left out/.test(t));
  assert.deepEqual(said, ["2 files from the goal chat were left out: the goal's folder already has a file with that name."]);
});

test("the chat and the file are opened as the owner, never as the server", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  await drop(w, goal, OWNER);
  assert.equal(kept(w).length, 2);
  for (const c of w.state.calls.filter((x: Any) => ["chat.message.get", "files.copy"].includes(x.cap)))
    assert.equal(c.by, OWNER, c.cap);
});

test("a goal whose project cannot be opened gets no folder among somebody's own files, and says so once", async () => {
  let open = false;
  const w = world({ count: 10, fakes: { "projects.get": () => (open ? { project: { folderId: "fld_project" } } : refuse()) } });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_closed" }));
  assert.deepEqual([...w.state.folders.keys()], ["fld_personal"], "nothing was made anywhere else");
  for (let i = 0; i < 3; i++) {
    w.tick(60_000);
    await w.sweep();
  }
  assert.deepEqual([...w.state.folders.keys()], ["fld_personal"]);
  assert.equal(texts(w, goal.id).filter((t) => /could not make the goal's folder/.test(t)).length, 1);
  open = true;
  w.tick(60_000);
  await w.sweep();
  assert.equal([...w.state.folders.values()][1]?.parent, "fld_project", "made in the project as soon as it opens");
  const made = w.state.calls.filter((x: Any) => ["projects.get", "files.folder.create"].includes(x.cap));
  assert.ok(made.length > 1);
  for (const c of made) assert.equal(c.by, OWNER, `${c.cap} at a check-in`);
});

test("a plan that got no task list, because its project was closed at the start, gets it at a later look", async () => {
  let open = false;
  const project = { project: { folderId: "fld_project", recordId: "rec_project" } };
  // the server itself may never open this project, only the owner may
  const w = world({ count: 10, fakes: { "projects.get": (_: Any, who: Any) => (open && who.id === OWNER ? project : refuse()) } });
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_closed" }));
  const root = (): Any => w.state.calls.find((c: Any) => c.cap === "tasks.create" && c.input.notes?.["goal.root"]);
  assert.equal(root(), undefined);
  w.tick(60_000);
  await w.sweep();
  open = true;
  w.tick(60_000);
  await w.sweep();
  assert.equal(root()?.input.recordId, "rec_project");
  assert.equal(texts(w, goal.id).filter((t) => /could not make the plan's task list/.test(t)).length, 1);
});

test("the same file sent a second time is not called kept again, and one taken out of the folder meanwhile is kept anew", async () => {
  // as Files does it: a second file of the same name in one folder is refused
  const w: Any = world({
    count: 10,
    fakes: {
      "files.copy": (i: Any) => {
        const name = `copy of ${i.fileId}`;
        if (w.state.files.some((f: Any) => f.name === name)) throw Object.assign(new Error("taken"), { code: "validation.duplicate" });
        w.state.files.push({ folderId: i.toFolderId, name, text: "" });
        return { file: { fileId: `fil_${i.fileId}` } };
      },
      "chat.message.get": (i: Any) => ({ message: { messageId: i.messageId, attachments: ["fil_brief"] } }),
    },
  });
  const { goal } = await w.call("goals.create", labGoal());
  const send = (messageId: string): Promise<unknown> =>
    w.message({ threadId: goal.threadId, messageId, author: { kind: "person", id: OWNER } });
  const said = (): string[] => texts(w, goal.id).filter((t) => /from the goal chat/.test(t)).map((t) => t.split(" from")[0]!);
  await send("msg_1");
  await send("msg_2");
  assert.deepEqual(said(), ["Kept 1 file", "1 file"], "the second time it is left out, not kept");
  w.state.files.length = 0;
  await send("msg_3");
  assert.deepEqual(kept(w), ["copy of fil_brief"]);
  assert.deepEqual(said(), ["Kept 1 file", "1 file", "Kept 1 file"]);
});

test("two goals with the same title each have their own folder, also when they start together", async () => {
  const w = world({ count: 10 });
  const start = async (): Promise<string> => (await w.call("goals.create", labGoal())).goal.folderId;
  const first = [await start(), await start()];
  assert.deepEqual(first.map((i) => w.state.folders.get(i)!.name), ["300 registrations for Lab 8", "300 registrations for Lab 8 2"]);
  const all = [...first, ...(await Promise.all([start(), start()]))];
  assert.ok(all.every(Boolean), JSON.stringify(all));
  assert.equal(new Set(all).size, 4);
});

test("a goal never takes a folder somebody made by hand, whatever its number or capitals", async () => {
  const w = world({ count: 10 });
  const first = (await w.call("goals.create", labGoal())).goal.folderId;
  const { parent, name } = w.state.folders.get(first)!;
  const byHand = [`${name} 2`, `${name.toUpperCase()} 3`];
  byHand.forEach((n, i) => w.state.folders.set(`fld_hand${i}`, { name: n, parent: parent! }));
  const second = (await w.call("goals.create", labGoal())).goal.folderId;
  assert.equal(w.state.folders.get(second)!.name, `${name} 4`);
});

test("a folder Files does not list, and a try nobody knows the end of, give the goal the next number", async () => {
  const seen: string[] = [];
  const refusals = [{ code: "validation.duplicate" }, { code: "validation.precondition_failed", details: { reason: "may_have_taken_effect" } }];
  const w = world({ count: 10, fakes: { "files.folder.create": (i: Any) => {
    if (i.name === "Goals") return { folder: { folderId: "fld_goals", name: i.name } };
    seen.push(i.name);
    const no = refusals[seen.length - 1];
    if (no) throw Object.assign(new Error("no"), no);
    return { folder: { folderId: "fld_own", name: i.name } };
  } } });
  assert.equal((await w.call("goals.create", labGoal())).goal.folderId, "fld_own");
  assert.deepEqual(seen.map((n) => n.slice(-2)), [" 8", " 2", " 3"]);
});

test("a title Files can not use as a name still gives the goal a folder, with the words a person can read", async () => {
  const w = world({ count: 10 });
  const names: string[] = [];
  for (const title of ["Beta\n**now**\u202e [a](https://b.example)", "\u200b", ".."]) {
    const { folderId } = (await w.call("goals.create", labGoal({ title }))).goal;
    names.push(w.state.folders.get(folderId)?.name ?? "none");
  }
  assert.deepEqual(names, ["Beta **now** [a](https:--b.example)", "Goal", "Goal 2"]);
});
