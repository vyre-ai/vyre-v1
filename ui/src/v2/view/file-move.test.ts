// "Move it somewhere else" on a file lists folders, moves the file to the one picked, and Undo moves it back.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../library/test-compat.ts";
import { fileOf } from "./live.ts";
import { foldersFor, placed } from "./file-move.ts";
import type { SurfaceData } from "../surface.ts";

after(async () => {
  await closeBrowser();
});

test("Move it somewhere else moves the file to the folder picked, and Undo takes it back", async () => {
  const h = await openSurface(import.meta.dirname, { view: "file", id: "gdoc" });
  await h.ready();
  await h.page.locator('[data-a="place"]').click();
  await h.page.locator('.ch [data-a="moveask"]').click();
  await h.page.locator('[data-a="moveto"]', { hasText: "Team papers" }).click();
  await h.page.getByText("Moved Intake notes to Team papers.").waitFor();
  await h.page.locator('[data-a="place"]', { hasText: "Team papers" }).waitFor();
  await h.page.getByRole("button", { name: "Undo" }).click();
  await h.page.getByText("Intake notes is back.").waitFor();
  const moves = (await h.acts()).filter((a) => a.a === "file.move").map((a) => a.input as { file: string; to: string });
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[0], { file: "gdoc", to: "f_team" });
  assert.notEqual(moves[1]!.to, "f_team");
  assert.deepEqual(h.errors, []);
  await h.close();
});

test("a file's page names the folder it is in, and keeps \"Files\" when that cannot be read", async () => {
  const file = fileOf({ file: { fileId: "f1", folderId: "d1", name: "a.csv", kind: "file", mime: "text/csv", size: 1, updatedAt: 1, updatedBy: "u" }, text: "a,b" });
  const asked: unknown[] = [];
  const data = (answer: () => Promise<unknown>): SurfaceData => ({ get: (_q: string, i: unknown) => (asked.push(i), answer()) }) as unknown as SurfaceData;
  assert.equal((await placed(data(() => Promise.resolve({ folder: { name: "Personal" } })), file)).place, "Personal");
  assert.deepEqual(asked, [{ folderId: "d1" }]);
  assert.equal((await placed(data(() => Promise.reject(new Error("no"))), file)).place, "Files");
  assert.equal((await placed(data(() => Promise.reject(new Error("never asked"))), { ...file, folder: undefined, place: "Website" })).place, "Website");
});

test("Move offers folders inside folders, named with the folder above, and not the one the file is in", async () => {
  const inside: Record<string, unknown> = {
    p: { folders: [{ folderId: "c", name: "Contracts", fileCount: 0, folderCount: 1, parentId: "p" }, { folderId: "here", name: "Letters", fileCount: 1, folderCount: 0, parentId: "p" }] },
    c: { folders: [{ folderId: "s", name: "Signed", fileCount: 0, folderCount: 0, parentId: "c" }] },
    all: { folders: [{ folderId: "p", name: "Website", fileCount: 0, folderCount: 2 }] },
  };
  const get = (q: string, i: { folderId?: string }) => {
    if (q === "files.place.roots") return Promise.resolve({ roots: [{ key: "projects", title: "Projects", folderId: "all", count: 1 }] });
    if (q === "files.place.folder") return Promise.resolve(inside[i.folderId ?? ""]);
    return Promise.reject(Object.assign(new Error("none"), { code: "validation.unknown_capability" }));
  };
  const ctx = { data: { get } } as unknown as Parameters<typeof foldersFor>[0];
  const list = await foldersFor(ctx, "here");
  assert.deepEqual(list.map((f) => [f.id, f.label]), [["p", "Website"], ["c", "Website / Contracts"], ["s", "Website / Contracts / Signed"]]);
});
