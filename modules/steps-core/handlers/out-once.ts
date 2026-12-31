// What went wrong in a step that reaches outside: may it be tried again without anything going out twice, and what a refusal says.
import { noEffect, nothingLeft } from "../../../kernel/src/idempotency/index.ts";
import { saidNo } from "../../../lib/provider-no.ts";
import { stepError } from "../projections.ts";

/** Outward capabilities that change something with one request only, so a clear no to it means nothing was done. One that does more than that (a document made, then moved) is not here. */
const ONE_REQUEST: ReadonlySet<string> = new Set([
  "connectors.run",
  "github.issue.comment",
  "github.issue.create",
  "google.calendar.create_event",
  "google.drive.create_folder",
  "google.gmail.create_draft",
  "google.sheets.append_values",
  "ms.calendar.create_event",
  "ms.drive.create_folder",
  "ms.mail.create_draft",
]);

/** `asked`: the capability that was called, once it was. */
export interface Act {
  asked?: string;
}
/** A mail to several people that stopped halfway: the next try goes only to those who certainly did not get it. */
const restOnly = (e: object): boolean =>
  (e as { error?: { details?: { restOnly?: unknown } } }).error?.details?.restOnly === true;

/** Run a step whose one call is the whole step: what is certain about that call is certain about the step, and its error says so (the engine reads it before it tries again). */
export async function outOnce<T>(run: (act: Act) => Promise<T>): Promise<T> {
  const act: Act = {};
  try {
    return await run(act);
  } catch (e) {
    if (typeof e !== "object" || e === null) throw e;
    const nothing =
      act.asked === undefined || nothingLeft(e) || restOnly(e) || (ONE_REQUEST.has(act.asked) && saidNo(e));
    throw nothing ? noEffect(e) : e;
  }
}

/** What a refusal of a stored mailbox, number or connection says: the step and the thing, never an id. Null for any other failure. */
export function accountRefusal(e: unknown, title: string, input: Record<string, unknown>): Error | null {
  const code = (e as { error?: { code?: string } } | null)?.error?.code;
  if (code !== "permission.no_grant" && code !== "permission.not_found") return null;
  const word =
    typeof input["mailboxId"] === "string"
      ? "mailbox"
      : typeof input["numberId"] === "string"
        ? "number"
        : typeof input["connectionId"] === "string"
          ? "connection"
          : null;
  if (word === null) return null;
  return stepError(
    code,
    `${title}: the person this automation runs as can no longer use the ${word} it names. Pick another, or ask for access to it.`,
    false,
  );
}
