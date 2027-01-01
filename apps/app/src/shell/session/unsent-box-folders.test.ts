import test from "node:test";
import assert from "node:assert/strict";
import { keepFoldersIn, keepWho, lastWho, recentFolders, usedFolder } from "../../../../../ui/src/v2/files/folder-memory.ts";
import { unsentBox } from "./unsent-box.ts";

test("the folders used last survive starting a chat in one, in the app's own store", () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  keepFoldersIn(unsentBox(store, "spc_1", "usr_a", "folders"));
  usedFolder({ id: "fld_1", name: "Harbor plans" });
  keepWho("agt_1");
  usedFolder({ id: "fld_2", name: "Clients" });
  assert.deepEqual(recentFolders().map((f) => f.name), ["Clients", "Harbor plans"]);
  assert.equal(lastWho(), "agt_1");
  keepFoldersIn(null);
});
