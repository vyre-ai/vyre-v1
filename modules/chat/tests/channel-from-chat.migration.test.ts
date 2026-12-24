// A channel made from a private chat used to hang under that chat, and nobody could open it. The upgrade lets it stand on its own, and it stays no freer than the chat it came from.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "../../../host/src/daemon/hosttables.ts";
import { openDb } from "../../../host/src/daemon/sqlite.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SQL = fs
  .readFileSync(path.join(ROOT, "modules/chat/migrations/0017_channel_from_chat.sql"), "utf8")
  .split("\n")
  .filter((l) => !l.startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

test("an old channel made from a chat stands on its own after the upgrade, and keeps the chat's level; other threads are left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-chanfrom-"));
  const db = openDb(path.join(dir, "modules.db"));
  const ran = migrate(db, ROOT, () => 1)
    .filter((r) => r.module === "chat")
    .map((r) => r.file);
  assert.ok(ran.includes("0017_channel_from_chat.sql"), "the numbered file ran");
  const cols = db.all("PRAGMA table_info(chat_thread)") as Array<{ name: string; notnull: number; dflt_value: unknown; type: string }>;
  const put = (row: Record<string, string>) => {
    const full: Record<string, string | number> = { ...row };
    for (const c of cols)
      if (c.notnull && c.dflt_value === null && !(c.name in full)) full[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : "x";
    const names = Object.keys(full);
    db.run(
      `INSERT INTO chat_thread (${names.map((n) => `"${n}"`).join(",")}) VALUES (${names.map(() => "?").join(",")})`,
      ...Object.values(full),
    );
  };
  put({ id: "thr_chat", kind: "dm" });
  put({ id: "thr_old", kind: "channel", parentThreadId: "thr_chat" });
  put({ id: "thr_own", kind: "channel" });
  put({ id: "thr_reply", kind: "thread", parentThreadId: "thr_own" });
  // twice: an upgrade that stopped half way runs again
  for (let i = 0; i < 2; i++) for (const s of SQL) db.run(s);
  const parents = Object.fromEntries(
    (db.all("SELECT id, parentThreadId AS p FROM chat_thread") as Array<{ id: string; p: string | null }>).map((r) => [r.id, r.p]),
  );
  assert.deepEqual(parents, { thr_chat: null, thr_old: null, thr_own: null, thr_reply: "thr_own" });
  assert.deepEqual(
    (db.all("SELECT thread, origin FROM chat_level_from") as Array<{ thread: string; origin: string }>).map((r) => ({ ...r })),
    [{ thread: "thr_old", origin: "thr_chat" }],
  );
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
