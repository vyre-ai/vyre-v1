// An agent's search or list never takes a mailbox that has not pulled for one with no mail (wishes run, 2 Jan 2027: the first pull found nothing, mail that came after it was not seen for
// minutes, and the agent told the person the mailbox was not connected). A mailbox that has not pulled lately is pulled first; one still behind is named in the answer.
import { can, num, rowsOf, str } from "../../projections.ts";
import type { MailCtx, Row } from "../../projections.ts";

/** Newer than this is not asked again. */
const FRESH_MS = 60_000;
/** An IMAP pull waits on the server for new mail (ingest.ts IDLE_WINDOW_MS), so a search starts one only for a mailbox that never pulled, and says "behind" after this long. */
const IMAP_BEHIND_MS = 15 * 60_000;
const MOST = 5;
const STOPPED: ReadonlySet<string> = new Set(["paused", "disconnected"]);

/** Pulls what is behind, and says what still is. Only for an agent: a person's screen has its own sync button. */
export async function catchUp(ctx: MailCtx, mailboxId?: string): Promise<string | undefined> {
  if (ctx.principal.kind !== "agent") return undefined;
  const age = (r: Row): number => (num(r, "lastSyncAt") ? ctx.now() - num(r, "lastSyncAt") : Infinity);
  const behind = (): Row[] =>
    rowsOf(ctx.db.all(`SELECT * FROM mail_mailbox WHERE deleted_at IS NULL`)).filter(
      (r) =>
        str(r, "provider") !== "inbound_only" && !num(r, "paused") && !STOPPED.has(str(r, "state")) &&
        (!mailboxId || str(r, "id") === mailboxId) &&
        age(r) >= (str(r, "provider") !== "imap" ? FRESH_MS : num(r, "lastSyncAt") ? IMAP_BEHIND_MS : 0) &&
        can(ctx, "view", { type: "mailbox", id: str(r, "id") }),
    );
  const due = behind().filter((r) => str(r, "provider") !== "imap" || !num(r, "lastSyncAt"));
  for (const box of due.slice(0, MOST)) {
    try {
      await ctx.call("mail.sync_now", { mailboxId: str(box, "id") });
    } catch (e) {
      ctx.log.warn("mail: a search could not sync first", { mailboxId: str(box, "id"), error: e instanceof Error ? e.name : "unknown" });
    }
  }
  const left = behind();
  if (left.length === 0) return undefined;
  const lines = left.slice(0, MOST).map((r) => {
    const at = num(r, "lastSyncAt");
    const since = at ? `not synced since ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC` : "not synced yet";
    const lost = str(r, "state") === "error" ? " Its last sync failed: if it fails again, the person signs in to that mailbox again." : "";
    return `${str(r, "address")} has ${since}: call mail_sync_now with mailboxId ${str(r, "id")}, then search again.${lost}`;
  });
  return `Newer mail may be missing, so do not say there is no mail. ${lines.join(" ")}`;
}
