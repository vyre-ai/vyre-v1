// What was really written in a chat, for its one page (chat.transcript.brief). The saved steps exist only where an agent worked, so the words come from the messages themselves: an edit
// shows as edited, a deleted message stays off, and a reader gets nothing from before the floor the caller gives. The steps of the agents stay from the saved rows.
import { redact } from "../../../agent/src/transcript/index.ts";
import type { Turn } from "../../../agent/src/transcript/index.ts";
import { turnIdOf } from "../../../lib/turn-id.ts";
import { refOf } from "../projections.ts";
import type { Db } from "../projections.ts";
import { isEnvelope } from "./private.ts";

type Row = Record<string, unknown>;

/** Text with the differences a saved step and its posted message may have (spacing, line breaks) taken out. */
const bare = (s: string): string => redact(s).text.replace(/\s+/g, "");

function turnFrom(threadId: string, m: Row, role: "person" | "agent"): Turn {
  return {
    threadId,
    n: 0,
    role,
    authorId: String(m["author"]),
    engine: null,
    model: null,
    at: Number(m["createdAt"]),
    parts: [{ kind: "text", text: String(m["body"]) }],
    links: [],
    tokens: { in: 0, out: 0 },
  };
}

/**
 * The turns of a chat page: every person's message as it stands now, the saved turns for the rest, oldest first. A saved copy of a person's message is dropped in favour of the message;
 * words saved with no message behind them (a brief given to a helper) stay. An agent's message is added only when no saved turn holds its words.
 */
export function pageTurns(db: Db, threadId: string, floor: number, rows: Row[], turnsOf: (rows: Row[]) => Turn[]): Turn[] {
  const messages = db.all(
    "SELECT id, author, kind, body, createdAt, deleted_at FROM chat_message WHERE thread = ? ORDER BY threadSeq",
    threadId,
  ) as Row[];
  // a sealed message is unreadable here: its saved copy, if a turn made one, is what the page can show
  const readable = messages.filter((m) => !isEnvelope(m["body"]));
  const byPerson = (m: Row): boolean => m["kind"] === "text" && refOf(String(m["author"])).kind === "person";
  const replaced = new Set(readable.filter(byPerson).map((m) => turnIdOf("p", String(m["id"]))));
  const saved = turnsOf(rows.filter((r) => !replaced.has(String(r["turnId"]))));
  const shown = readable.filter(
    (m) => m["deleted_at"] === null && Number(m["createdAt"]) >= floor && String(m["body"] ?? "").trim() !== "",
  );
  const savedWords = bare(
    saved
      .filter((t) => t.role === "agent")
      .flatMap((t) => t.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])))
      .join(""),
  );
  const added = [
    ...shown.filter(byPerson).map((m) => turnFrom(threadId, m, "person")),
    ...shown
      .filter((m) => m["kind"] === "agent" && !savedWords.includes(bare(String(m["body"]))))
      .map((m) => turnFrom(threadId, m, "agent")),
  ];
  // sorting is stable: at the same moment the person's words come before the answer to them
  return [...added, ...saved].sort((a, b) => a.at - b.at).map((t, i) => ({ ...t, n: i + 1 }));
}
