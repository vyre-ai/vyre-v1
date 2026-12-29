// What the Vault says about sign-in files a crash left on the disk (host/src/seams/signin-left.ts): may they go? Nothing found there is ever saved. Vyre renews Codex and Grok itself and places no
// renewing key (host/src/seams/signin-renew.ts), and a Claude file names no account, so it cannot be matched to a sign-in. Run only as the host's own call (vault.signin_left;
// host/src/daemon/consumers.ts refuses any other caller).
import { LEFT, providerOfFiles, readSignin } from "../../../host/src/seams/signin-refresh.ts";
import { rowsOf, str } from "../projections.ts";
import type { VaultCtx } from "../projections.ts";
import { ensureProviders, live } from "./providers.ts";
import { hostOf } from "./use.ts";

export interface LeftAnswer {
  clear: boolean;
  reason: string;
}

export async function signinLeft(ctx: VaultCtx, input: { ticket: string; asker: string }): Promise<LeftAnswer> {
  ensureProviders(ctx);
  const held = typeof input?.ticket === "string" ? (hostOf()?.refreshed?.take(input.ticket, LEFT) ?? null) : null;
  if (!held || held.asker !== input.asker) return { clear: false, reason: "gone" };
  const provider = providerOfFiles(held.files);
  if (provider !== "claude-code") return { clear: true, reason: "renewed_by_vyre" };
  const back = readSignin(provider, held.files);
  if (!back.ok) return { clear: true, reason: back.why };
  // two sign-ins ran on these files: neither's copy is worth keeping
  if (held.signinNo === "") return { clear: true, reason: "shared" };
  const has = rowsOf(ctx.db.all(`SELECT * FROM vault_provider WHERE "owner" = ?`, held.asker)).some(
    (p) => live(p) && str(p, "connection") === "subscription" && str(p, "providerKey") === provider,
  );
  // not saved over a sign-in, and not thrown away while the person has one of this kind. The next turn of theirs replaces and removes it.
  return has ? { clear: false, reason: "names_no_account" } : { clear: true, reason: "no_such_signin" };
}
