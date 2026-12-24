// The one-time yes for a saved key in a command (design part 10). An agent's command that carries a key and matches no rule asks the person; their yes is kept here, for that exact command, once.
import { sha256Hex } from "../../kernel/src/log/hash.ts";
import type { Db } from "./projections.ts";

const SCHEMA = `CREATE TABLE IF NOT EXISTS terminal_key_yes (
  person_id TEXT NOT NULL, agent_id TEXT NOT NULL, command_hash TEXT NOT NULL, until_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, agent_id, command_hash)
)`;
/** A yes waits this long for the agent to run the command. */
const FOR_MS = 60 * 60_000;

export interface KeyCommand {
  command: string;
  env?: Record<string, string> | undefined;
  /** The command is handed the key itself: the card the person read said so (lib/key-command.ts). */
  direct?: boolean | undefined;
  /** Where it runs, as the card said it: the folder, the computer's name, and which computer that is. */
  folder?: string | undefined;
  computer?: string | undefined;
  on?: string | undefined;
}

/** What a yes is for: this command, in this folder on this computer, in this chat, on a card that did or did not say the agent gets the key. */
const hashOf = (c: KeyCommand, chat: string): string =>
  sha256Hex(JSON.stringify([chat, c.direct === true, c.command.trim(), Object.entries(c.env ?? {}).sort(), c.folder ?? "", c.computer ?? "", c.on ?? ""]));

export function keepYes(db: Db, personId: string, agentId: string, chat: string, c: KeyCommand, now: number): void {
  db.run(SCHEMA);
  db.run(
    "INSERT OR REPLACE INTO terminal_key_yes (person_id, agent_id, command_hash, until_at) VALUES (?, ?, ?, ?)",
    personId,
    agentId,
    hashOf(c, chat),
    now + FOR_MS,
  );
}

/** True once for a yes that is still good; the yes is gone after it. */
export function takeYes(db: Db, personId: string, agentId: string, chat: string, c: KeyCommand, now: number): boolean {
  db.run(SCHEMA);
  const where = "WHERE person_id = ? AND agent_id = ? AND command_hash = ?";
  const key = [personId, agentId, hashOf(c, chat)];
  const row = db.all(`SELECT until_at FROM terminal_key_yes ${where}`, ...key)[0] as { until_at?: number } | undefined;
  if (!row) return false;
  db.run(`DELETE FROM terminal_key_yes ${where}`, ...key);
  return Number(row.until_at) >= now;
}
