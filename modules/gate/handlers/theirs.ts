// Is a held act about one person's own things: their own mailbox, their own private file, folder, chat or Vault item? Then only they decide it. The test is the rule itself: if no owner or admin of the
// Space could do it by hand, a yes from one of them must not do it either. A company thing stays with whoever may do it by hand.
import type { GateCtx } from "../projections.ts";

const ADMIN_ROLES = ["rol_owner", "rol_admin"] as const;
/** The capability that shares, and where in its input the thing it shares is named. */
const SHARED: Record<string, (i: Record<string, unknown>) => unknown> = {
  "access.share": (i) => i["resource"],
  "vault.share": (i) => i["resource"],
  "files.share": (i) => ({ type: "file", id: i["fileId"] }),
  "files.share_external": (i) => ({ type: "file", id: i["fileId"] }),
  "threads.members.add": (i) => ({ type: "thread", id: i["threadId"] }),
  "threads.invite_guest": (i) => ({ type: "thread", id: i["threadId"] }),
};

/** Their own account is always theirs. Any other address they opened (for an agent, say) is the company's while the Space can use it, and theirs once only they, or people they chose, can. */
async function ownMailbox(ctx: GateCtx, mailboxId: unknown, person: string): Promise<boolean> {
  if (typeof mailboxId !== "string") return false;
  const r = (await ctx.call!("mail.mailbox.get", { mailboxId })) as { mailbox?: { ownerId?: string; kind?: string; privacy?: string } };
  const box = r.mailbox;
  if (box?.ownerId !== person || box.kind === "shared") return false;
  return box.kind === "personal" || box.privacy !== "space";
}

export async function theirsAlone(ctx: GateCtx, capName: string, input: unknown, person: string): Promise<boolean> {
  const i = (input ?? {}) as Record<string, unknown>;
  if (capName.startsWith("mail.")) return ownMailbox(ctx, i["mailboxId"], person);
  const at = SHARED[capName];
  if (!at) return false;
  const resource = at(i) as { type?: unknown; id?: unknown } | undefined;
  if (typeof resource?.type !== "string" || typeof resource.id !== "string") return false;
  for (const roleId of ADMIN_ROLES) {
    const role = (await ctx.call!("access.roles.get", { roleId })) as { holders?: { id?: string }[] };
    for (const h of role.holders ?? []) {
      if (!h.id || h.id === person || !h.id.startsWith("usr_")) continue;
      const d = (await ctx.call!("access.check", { principal: { kind: "person", id: h.id }, action: { level: "manage" }, resource })) as { decision?: { effect?: string } };
      if (d.decision?.effect === "allow") return false;
    }
  }
  return true;
}
