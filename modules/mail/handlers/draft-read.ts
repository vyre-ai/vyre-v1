// A draft as a person reads it, and one mark over it (lib/pinned-words.ts). What was read is what goes out: mail.message.get hands out the mark,
// mail.draft and mail.send take it back, and a card's yes compares the same one.
import { wordsMark } from "../../../lib/pinned-words.ts";
import { wordsOf } from "../../../lib/clean-mail.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { first, readParties, str, strOrNull } from "../projections.ts";
import type { MailCtx, Party, Row } from "../projections.ts";

export interface DraftRead {
  from: string;
  to: Party[];
  cc: Party[];
  bcc: Party[];
  subject: string;
  text: string | undefined;
  html: string | undefined;
  files: string[];
}

const escaped = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The words of a formatted version, with where each link goes: the same reading a held mail is written from. */
export const htmlAsWords = wordsOf;

/** A formatted version made from words: paragraphs and line breaks, nothing else. */
export const wordsAsHtml = (text: string): string =>
  text
    .split(/\n{2,}/)
    .map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

function fileIds(value: string): string[] {
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list)
      ? list.flatMap((f: unknown) => {
          const id = (f as { fileId?: unknown } | null)?.fileId;
          return typeof id === "string" ? [id] : [];
        })
      : [];
  } catch {
    return []; // an unreadable list is no files, here and in what is sent
  }
}

export function draftRead(db: MailCtx["db"], id: string): DraftRead {
  const row: Row | null = first(db.all(`SELECT * FROM mail_message WHERE id = ?`, id));
  const body: Row | null = first(db.all(`SELECT * FROM mail_body WHERE "messageId" = ?`, id));
  const html = strOrNull(body, "html") ?? undefined;
  const text =
    strOrNull(body, "text") ?? (html === undefined ? strOrNull(row, "body") || undefined : htmlAsWords(html));
  return {
    from: str(row, "fromAddress"),
    to: readParties(str(row, "toAddresses")),
    cc: readParties(str(row, "ccAddresses")),
    bcc: readParties(strOrNull(body, "bcc") ?? "[]"),
    subject: str(row, "subject"),
    text,
    html,
    files: fileIds(str(row, "attachments")),
  };
}

export const stampOf = (read: DraftRead): Promise<string> => wordsMark(read);

/** Refuses unless the draft is still what the stamp was taken from. Write or compose in the same turn this returns. */
export async function mustBeAsRead(ctx: Pick<MailCtx, "db" | "trace">, id: string, stamp: string): Promise<void> {
  const seen = draftRead(ctx.db, id);
  const same = (await stampOf(seen)) === stamp && JSON.stringify(draftRead(ctx.db, id)) === JSON.stringify(seen);
  if (!same)
    throw fail("validation.precondition_failed", ctx.trace.traceId, {
      message: "This draft changed since you read it. Nothing was sent.",
      details: { reason: "draft_changed" },
    });
}
