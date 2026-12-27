// The tool names each chat's CLI engine was given (agent/src/mcp/told-names.ts), kept so a restart or an update cannot make one vanish. Names only, no words of the chat.
import type { ToldNames } from "../../agent/src/mcp/told-names.ts";
import type { Db } from "./projections.ts";

export function toldNames(db: Db): ToldNames {
  db.run("CREATE TABLE IF NOT EXISTS mcp_told_names (chat_key TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (chat_key, name))");
  return {
    get: (key) => (db.all("SELECT name FROM mcp_told_names WHERE chat_key = ? ORDER BY name", key) as Array<{ name: string }>).map((r) => r.name),
    add: (key, names) => {
      for (const n of names) db.run("INSERT OR IGNORE INTO mcp_told_names (chat_key, name) VALUES (?, ?)", key, n);
    },
  };
}
