// What is remembered about who put a chat in a folder, and so which folder is lent to its agents: only a person's own act records it, anyone's change of folder forgets it, and a copy
// carries it only for the person who chose.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { carryFolderBy, keepFolderBy } from "../handlers/folder-by.ts";
import { lentFolder } from "../../../lib/lent-folder.ts";
import type { ChatCtx } from "../projections.ts";

function world() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("CREATE TABLE chat_thread (id TEXT PRIMARY KEY, folderId TEXT, parentThreadId TEXT)");
  raw.exec(fs.readFileSync(new URL("../migrations/0025_folder_by.sql", import.meta.url), "utf8"));
  const db = { run: (sql: string, ...a: string[]) => void raw.prepare(sql).run(...a), all: (sql: string, ...a: string[]) => raw.prepare(sql).all(...a) };
  const as = (id: string, how: { byHand?: boolean; actingFor?: string }) => ({ db, principal: { id, kind: id.startsWith("usr_") ? "person" : "agent" }, ...how }) as unknown as ChatCtx;
  const dana = as("usr_dana", { byHand: true });
  const noah = as("usr_noah", { byHand: true });
  const agent = as("agt_cy", { actingFor: "usr_dana" });
  const put = (ctx: ChatCtx, thread: string, folder: string | null) => {
    raw.prepare("INSERT INTO chat_thread (id, folderId) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET folderId = excluded.folderId").run(thread, folder);
    keepFolderBy(ctx, thread, folder);
  };
  const copy = (ctx: ChatCtx, from: string, to: string) => {
    raw.prepare("INSERT INTO chat_thread (id, folderId) SELECT ?, folderId FROM chat_thread WHERE id = ?").run(to, from);
    carryFolderBy(ctx, from, to);
  };
  return { raw, db, dana, noah, agent, put, copy, lent: (thread: string) => lentFolder(db, thread) };
}

test("a folder a person chose is lent, and one an agent chose is not, whoever it works for", () => {
  const w = world();
  w.put(w.dana, "a", "fld_pay");
  assert.deepEqual(w.lent("a"), { folder: "fld_pay", person: "usr_dana" });
  w.put(w.agent, "b", "fld_pay");
  assert.equal(w.lent("b"), undefined);
});

test("taking a chat out forgets the lending, so putting it back does not bring it back", () => {
  for (const who of ["dana", "noah", "agent"] as const) {
    const w = world();
    w.put(w.dana, "a", "fld_pay");
    w.put(w[who], "a", null);
    w.put(w.agent, "a", "fld_pay");
    assert.equal(w.lent("a"), undefined, `taken out by ${who}`);
  }
});

test("an agent choosing the folder a chat is already in leaves the person's choice", () => {
  const w = world();
  w.put(w.dana, "a", "fld_pay");
  w.put(w.agent, "a", "fld_pay");
  assert.deepEqual(w.lent("a"), { folder: "fld_pay", person: "usr_dana" });
});

test("a copy carries the lending only when the person who chose the folder copies it", () => {
  const w = world();
  w.put(w.dana, "a", "fld_pay");
  w.copy(w.dana, "a", "mine");
  w.copy(w.noah, "a", "noahs");
  w.copy(w.agent, "a", "agents");
  assert.deepEqual(w.lent("mine"), { folder: "fld_pay", person: "usr_dana" });
  assert.equal(w.lent("noahs"), undefined);
  assert.equal(w.lent("agents"), undefined);
});

test("the lending counts only while the chat is still in the chosen folder", () => {
  const w = world();
  w.put(w.dana, "a", "fld_pay");
  w.raw.prepare("UPDATE chat_thread SET folderId = 'fld_other' WHERE id = 'a'").run();
  assert.equal(w.lent("a"), undefined);
});
