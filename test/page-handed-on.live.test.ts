// A remembered fact also reaches others in a file that is copied or moved. It waits for its person when somebody who reads the new place may not open the fact.
import test from "node:test";
import assert from "node:assert/strict";
import { draft, FACT, world } from "./handed-facts-kit.ts";

for (const [what, reader, layer] of [["guest", "usr_tess", "space"], ["colleague", "usr_noah", "person"]] as const)
  for (const how of ["files_copy", "files_move"] as const)
    test(`${how}: a draft that holds the fact waits before it lands where a ${what} reads`, { timeout: 120_000 }, async (t) => {
      const w = await world(t, layer, reader);
      const fileId = await draft(w);
      const into = w.folderOf("Own");
      await w.give("folder", into);
      const there = () => w.q("files_file", "SELECT id FROM files_file WHERE folder_id = ? AND name LIKE ?", into, "draft%").length;
      await w.sayIn(w.thread, w.tool(how, { fileId, toFolderId: into }), () => there() > 0);
      assert.equal(there(), 0, "it is not there before the yes");
      assert.equal(w.holds(w.thread).length, 1);
    });

test("files_folder_move: a folder with the fact deep in it waits before a colleague can read it, one without it does not", { timeout: 120_000 }, async (t) => {
  const w = await world(t, "person", "usr_noah");
  const into = w.folderOf("Own");
  await w.give("folder", into);
  const parentOf = (f: string): unknown => w.q("files_folder", "SELECT parent_id FROM files_folder WHERE id = ?", f)[0]!["parent_id"];
  for (const [name, text, waits] of [["Lunch", "<p>Soup on Monday</p>", false], ["Prices", `<p>${FACT}</p>`, true]] as const) {
    const top = await w.newFolder(name, w.root);
    await w.ok("files.create", { folderId: await w.newFolder("Deeper", top), name: "page.html", content: { text } });
    await w.give("folder", top);
    await w.go(w.thread, w.tool("files_folder_move", { folderId: top, toParentId: into, ...w.key() }));
    assert.equal(parentOf(top), waits ? w.root : into, name);
    assert.equal(w.holds(w.thread).length, waits ? 1 : 0, name);
  }
});
