// The chat a reply or a message is in: whoever is kept out of the chat may not know of either (gateway/unseen-ids.ts).
export interface ChatOfDb {
  all(sql: string, ...args: unknown[]): unknown[];
}

const WHERE = {
  turn: { table: "engine_turns", sql: "SELECT thread_id AS chat FROM engine_turns WHERE turn_id = ?" },
  // a deleted message is still one of its chat
  message: { table: "chat_message", sql: "SELECT thread AS chat FROM chat_message WHERE id = ?" },
} as const;

/** null when nothing has this id. */
export function chatOf(db: ChatOfDb, type: keyof typeof WHERE, id: string): string | null {
  const { table, sql } = WHERE[type];
  // a module makes its table when it is first used; before that there is nothing in it
  if (db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).length === 0) return null;
  return (db.all(sql, id)[0] as { chat: string } | undefined)?.chat ?? null;
}
