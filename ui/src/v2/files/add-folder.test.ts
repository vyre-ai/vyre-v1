import { test } from "node:test";
import assert from "node:assert/strict";
import { addTree, saidTree, treeOf, walk } from "./add-folder.ts";
import type { Entry } from "./add-folder.ts";
import type { SurfaceData } from "../surface.ts";

const at = (path: string): File => Object.assign(new File(["x"], path.split("/").pop()!), { webkitRelativePath: path });

/** Folders by "parent/name"; a name twice in one folder is refused, as the server does. */
function fake(has: string[] = []): { data: SurfaceData; folders: string[]; files: string[] } {
  const folders = [...has];
  const files: string[] = [];
  const data = {
    async act(cap: string, input: Record<string, string>) {
      if (cap === "files.place.newFolder") {
        const id = `${input["parentId"]}/${input["name"]}`;
        if (folders.includes(id)) throw Object.assign(new Error("taken"), { code: "validation.duplicate" });
        folders.push(id);
        return { folder: { folderId: id, name: input["name"] } };
      }
      files.push(`${input["folderId"]}/${input["name"]}`);
      return { file: { fileId: input["name"], name: input["name"] } };
    },
  } as unknown as SurfaceData;
  return { data, folders, files };
}

test("a chosen folder keeps its folders, each made once, and the computer's own files stay behind", async () => {
  const f = fake();
  const r = await addTree(f.data, undefined, "home", treeOf([at("Trip/a.txt"), at("Trip/.DS_Store"), at("Trip/day one/b.txt"), at("Trip/day one/c.txt")]));
  assert.deepEqual(f.folders, ["home/Trip", "home/Trip/day one"]);
  assert.deepEqual(f.files, ["home/Trip/a.txt", "home/Trip/day one/b.txt", "home/Trip/day one/c.txt"]);
  assert.equal(saidTree(r, "My files"), "Added the folder Trip (3 files) to My files.");
});

test("a folder name already there gets a number and the old one is not added to", async () => {
  const f = fake(["home/Trip"]);
  const r = await addTree(f.data, undefined, "home", treeOf([at("Trip/a.txt")]));
  assert.deepEqual(f.files, ["home/Trip (2)/a.txt"]);
  assert.equal(r.folders[0]!.name, "Trip (2)");
});

test("a dragged folder is read in every batch, with its empty folders", async () => {
  const leaf = (name: string): Entry => ({ name, isDirectory: false, file: (ok) => ok(new File(["x"], name)) });
  const dir = (name: string, ...batches: Entry[][]): Entry => ({
    name,
    isDirectory: true,
    createReader: () => {
      let n = 0;
      return { readEntries: (ok) => ok(batches[n++] ?? []) };
    },
  });
  const tree = await walk([dir("Trip", [leaf("a.txt"), dir("empty")], [leaf("b.txt")]), leaf("loose.txt")]);
  const f = fake();
  await addTree(f.data, undefined, "home", tree);
  assert.deepEqual(f.folders, ["home/Trip", "home/Trip/empty"]);
  assert.deepEqual(f.files, ["home/Trip/a.txt", "home/Trip/b.txt", "home/loose.txt"]);
});
