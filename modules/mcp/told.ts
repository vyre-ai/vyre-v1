// The tool names each chat's CLI engine was given (agent/src/mcp/told-names.ts), kept so a restart or an update cannot make one vanish. Names only, no words of the chat.
import type { ToldNames } from "../../agent/src/mcp/told-names.ts";
import type { Db } from "./projections.ts";

function ensure(db: Db): void {
  db.run("CREATE TABLE IF NOT EXISTS mcp_told_names (chat_key TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (chat_key, name))");
  db.run("CREATE TABLE IF NOT EXISTS mcp_told_gone (thread_id TEXT PRIMARY KEY)");
}

/** A chat erased for good takes its names with it. A chat in Trash keeps them: it can come back, and its engine still remembers them. */
export function forgetChat(db: Db, threadId: string): void {
  ensure(db);
  // an assistant may still be connected to the erased chat and ask for its tools again: nothing is written back for it
  db.run("INSERT OR IGNORE INTO mcp_told_gone (thread_id) VALUES (?)", threadId);
  const start = `${threadId}|`;
  db.run("DELETE FROM mcp_told_names WHERE substr(chat_key, 1, ?) = ?", start.length, start);
}

export function toldNames(db: Db): ToldNames {
  ensure(db);
  return {
    get: (key) => (db.all("SELECT name FROM mcp_told_names WHERE chat_key = ? ORDER BY name", key) as Array<{ name: string }>).map((r) => r.name),
    add: (key, names) => {
      if (db.all("SELECT 1 FROM mcp_told_gone WHERE thread_id = ?", key.split("|")[0]).length > 0) return;
      for (const n of names) db.run("INSERT OR IGNORE INTO mcp_told_names (chat_key, name) VALUES (?, ?)", key, n);
    },
  };
}
