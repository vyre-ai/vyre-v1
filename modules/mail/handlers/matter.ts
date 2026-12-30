// mail.matter: who an email would really go to and under which subjects, so its matter is taken on what leaves and not on what a call says (lib/matter.ts). Only the server asks.
import { namedMatter, subjectKey, type Matter } from "../../../lib/matter.ts";
import { isHostService } from "../../../lib/trust.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { fillSend } from "./extra/template.ts";
import type { MailCtx } from "../projections.ts";

export async function matter(ctx: MailCtx & { origin?: string; depth?: number }, input: { send: Record<string, unknown> }): Promise<Matter> {
  if (!isHostService(ctx.principal) && !(ctx.origin === "gate" && (ctx.depth ?? 0) === 0))
    throw fail("permission.role_lacks_permission", ctx.trace.traceId, { message: "Only the server asks this.", details: { reason: "system_only" } });
  const send = input.send;
  const one = (sql: string, id: unknown): Record<string, unknown> | undefined =>
    typeof id === "string" ? (ctx.db.all(sql, id)[0] as Record<string, unknown> | undefined) : undefined;
  const list = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : []);
  const draft = one(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, send["draftId"]);
  // as send.ts: an agent draft goes out as it is stored, whatever the call says
  const stored = draft && draft["status"] === "draft" && (draft["draftedByAgent"] || send["stamp"] !== undefined);
  let named: Record<string, unknown> = send;
  if (draft && (stored || send["to"] === undefined)) {
    const body = one(`SELECT bcc FROM mail_body WHERE "messageId" = ?`, draft["id"]);
    named = { ...send, to: list(draft["toAddresses"]), cc: list(draft["ccAddresses"]), bcc: list(body?.["bcc"]), subject: draft["subject"] };
  } else if (typeof send["templateKey"] === "string") {
    named = { ...send, subject: (await fillSend(ctx, { ...send } as Parameters<typeof fillSend>[1])).subject };
  }
  const out = namedMatter(named);
  // a reply is also about the message it answers, so it meets a new email on that subject
  const parent = one(`SELECT subject FROM mail_message WHERE id = ? AND deleted_at IS NULL`, send["replyToMessageId"]);
  if (parent) out.subjects = [...new Set([...out.subjects, subjectKey(parent["subject"])])];
  return out;
}
