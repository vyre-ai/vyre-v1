// Who may open a mail message or an Inbox conversation, for the check on an agent's words (lib/answer-closed.ts).
// Access files both under the whole Space, so its own answer is yes for every member, also for mail from a private mailbox. The mailbox decides, as it does in Mail and in the Inbox.
import type { RawDb } from "../ctx/db.ts";

type Thing = { type: string; id: string | null };
type Rows = Pick<RawDb, "all">;

const list = (v: unknown): string[] => {
  const all: unknown = typeof v === "string" && v !== "" ? JSON.parse(v) : [];
  if (!Array.isArray(all)) throw new Error("not a list");
  return all.map(String);
};

/** The two kinds of thing whose place in access says nothing about who may open them. */
export const isMail = (r: { type: string }): boolean => r.type === "mail_message" || r.type === "conversation";

/**
 * May this person open it? A message: whoever sees one of the mailboxes it is in. A conversation: its owner, or whoever sees every mailbox and number it holds, and only its owner when it is private.
 * What is not there or can not be read is closed. `sees` is access's own answer for one mailbox or number.
 */
export function mailOpen(db: Rows, sees: (person: string, box: Thing) => boolean, person: string, r: Thing): boolean {
  if (r.id === null) return false;
  try {
    if (r.type === "mail_message") {
      const row = db.all(`SELECT "mailboxId" AS box, "inboxIds" AS boxes FROM mail_message WHERE id = ?`, r.id)[0] as { box: string | null; boxes: string | null } | undefined;
      if (!row) return false;
      const boxes = list(row.boxes);
      return (boxes.length > 0 ? boxes : row.box ? [row.box] : []).some((id) => sees(person, { type: "mailbox", id }));
    }
    const row = db.all(`SELECT "ownerId" AS owner, "mailboxIds" AS boxes, "numberIds" AS numbers FROM inbox_conversation WHERE id = ?`, r.id)[0] as
      | { owner: string | null; boxes: string | null; numbers: string | null }
      | undefined;
    if (!row) return false;
    if (row.owner === person) return true;
    if (db.all(`SELECT 1 FROM inbox_private WHERE "conversationId" = ?`, r.id).length > 0) return false;
    const from = [...list(row.boxes).map((id) => ({ type: "mailbox", id })), ...list(row.numbers).map((id) => ({ type: "number", id }))];
    return from.length > 0 && from.every((x) => sees(person, x));
  } catch {
    return false; // it could not be read: nobody can say it is open
  }
}

/** The mailboxes whose own row says they are not the whole Space's. None when mail was never used here. */
export function closedBoxes(db: Rows): { id: string; privacy: string }[] {
  if (db.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mail_mailbox'").length === 0) return [];
  return db.all(`SELECT id, privacy FROM mail_mailbox WHERE privacy IN ('private', 'people') AND deleted_at IS NULL`) as { id: string; privacy: string }[];
}
