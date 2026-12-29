// What the Vault says about sign-in files a crash left on the disk (host/src/seams/signin-left.ts): may they go? A CLI that refreshed its sign-in just before the crash left the only copy that still
// works, so a newer sign-in of an account the person has here is saved first. Run only as the host's own call (vault.signin_left; host/src/daemon/consumers.ts refuses any other caller).
import { LEFT, compareFresh, providerOfFiles, readSignin } from "../../../host/src/seams/signin-refresh.ts";
import { rowsOf, str } from "../projections.ts";
import type { VaultCtx } from "../projections.ts";
import { resealOwn } from "./items.ts";
import { ensureProviders, fileMap, itemOf, live, refreshKept } from "./providers.ts";
import { inLine, signinNoOf } from "./signin-no.ts";
import { identityOf } from "./signins.ts";
import { hostOf } from "./use.ts";

export interface LeftAnswer {
  clear: boolean;
  reason: string;
}

/** Throws when the person's Vault is closed: then nobody can tell whether the files are the newer ones, and they stay. */
export async function signinLeft(ctx: VaultCtx, input: { ticket: string; asker: string }): Promise<LeftAnswer> {
  ensureProviders(ctx);
  const held = typeof input?.ticket === "string" ? (hostOf()?.refreshed?.take(input.ticket, LEFT) ?? null) : null;
  if (!held || held.asker !== input.asker) return { clear: false, reason: "gone" };
  const provider = providerOfFiles(held.files);
  // Vyre renews Codex itself and places no renewing key, so a file found in an agent's folder is never the better copy (host/src/seams/signin-renew.ts)
  if (provider === "codex") return { clear: true, reason: "renewed_by_vyre" };
  const back = readSignin(provider, held.files);
  if (!back.ok) return { clear: true, reason: back.why };
  // two sign-ins ran on these files, so either may have rewritten them: a reply that ends never saves those, and neither does this
  if (held.signinNo === "") return { clear: true, reason: "shared" };
  const mine = rowsOf(ctx.db.all(`SELECT * FROM vault_provider WHERE "owner" = ?`, held.asker)).filter(
    (p) => live(p) && str(p, "connection") === "subscription" && str(p, "providerKey") === provider,
  );
  if (mine.length === 0) return { clear: true, reason: "no_such_signin" };
  // files that name no account could be anybody's: never saved over a sign-in, and not thrown away while the person has one of this kind. The next turn of theirs replaces and removes them.
  if (back.identity === null) return { clear: false, reason: "names_no_account" };
  let reason = "other_account";
  for (const p of mine) {
    const known = identityOf(ctx, str(p, "id"))?.id ?? null;
    if (known !== null && known !== back.identity) continue;
    const it = itemOf(ctx, str(p, "itemId"));
    if (!it || str(it, "kind") !== "ai_subscription" || str(it, "owner") !== held.asker) continue;
    const id = str(p, "itemId");
    // in line with every other save of this item: it decides on what the one before it saved
    const saved = await inLine(id, async () => {
      // the person has signed in again since the files were placed: the new sign-in is the one to keep
      if (held.signinNo !== undefined && held.signinNo !== signinNoOf(ctx.db, id)) {
        reason = "signed_in_since";
        return false;
      }
      const ok = await resealOwn(ctx, it, (fields) => {
        const text = fields.find((f) => f.key === "credentials")?.value;
        const current = fileMap(text);
        const now = current ? readSignin(provider, current) : null;
        // the account is the row's, or the one its saved files name; where neither says, nothing is saved over it
        if ((known ?? (now?.ok ? now.identity : null)) !== back.identity) return null;
        reason = "older";
        if (now?.ok && (now.identity !== back.identity || compareFresh(back.fresh, now.fresh) <= 0)) return null;
        // a file with no number (left by an older version, or its list is gone) cannot be told from one of a replaced sign-in, so it is never saved
        if (typeof held.signinNo !== "string") {
          reason = "no_number";
          return null;
        }
        return fields.map((f) => (f.key === "credentials" ? { ...f, value: JSON.stringify(held.files) } : f));
      });
      if (ok) refreshKept(ctx, id, provider, JSON.stringify(held.files));
      return !!ok;
    });
    if (!saved) continue;
    return { clear: true, reason: "refreshed" };
  }
  return { clear: true, reason };
}
