import assert from "node:assert/strict";
import { test } from "node:test";
import { keepFoldersIn, keepWho, lastWho, recentFolders, usedFolder } from "./folder-memory.ts";
import { folderMenuHtml } from "./folder-menu.ts";

const disk = (): { getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

test("Open a folder lists the folders used last, newest first, five at most, then All folders", () => {
  keepFoldersIn(disk());
  for (const n of ["a", "b", "c", "d", "e", "f"]) usedFolder({ id: "f_" + n, name: "Folder " + n });
  usedFolder({ id: "f_c", name: "Folder c" });
  assert.deepEqual(recentFolders().map((f) => f.id), ["f_c", "f_f", "f_e", "f_d", "f_b"]);
  const names = [...folderMenuHtml(0, 0, "").matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(names, ["Folder c", "Folder f", "Folder e", "Folder d", "Folder b", "All folders"]);
});

test("a folder name is only text, and one person\x27s folders are not the next one\x27s", () => {
  keepFoldersIn(disk());
  usedFolder({ id: "f_x", name: "<img src=x>" });
  keepWho("mira");
  assert.ok(!folderMenuHtml(0, 0, "").includes("<img"));
  keepFoldersIn(disk());
  assert.deepEqual([recentFolders(), lastWho()], [[], ""]);
});
