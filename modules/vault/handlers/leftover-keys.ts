// Keys of AI accounts removed before removing erased them (ticket 751), listed and wiped for the account's owner only. Anything that cannot be shown to be unused is left alone.
import { fail } from "../../../host/src/routes/errors.ts";
import { atLeast, ensure, first, refuse, rowsOf, str } from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";
import { eraseKey, usedByAnother } from "./erase-key.ts";
import { bare, sitesNaming } from "./item-uses.ts";
import { levelOf } from "./items.ts";
import { ensureProviders } from "./providers.ts";

const metaOf = (ctx: VaultCtx, id: string): Row | null => first(ctx.db.all(`SELECT * FROM vault_meta WHERE "id" = ?`, id));

/** The part that needs no other module, so it can be asked again in the same step as the erase. The answer is when the account was removed, or null. */
function removedAt(ctx: VaultCtx, item: Row): number | null {
  const id = str(item, "id");
  if (item["deleted_at"] === null || item["deleted_at"] === undefined || usedByAnother(ctx, id, "")) return null;
  if (!first(ctx.db.all(`SELECT "itemId" FROM vault_secret WHERE "itemId" = ?`, id))) return null;
  const accounts = rowsOf(ctx.db.all(`SELECT * FROM vault_provider WHERE "itemId" = ?`, id));
  if (accounts.length === 0) return null;
  const me = ctx.principal.id;
  // the everyone key sits in a shared folder that only the engine reads; any other shared item may be somebody else's to use
  const mine = str(item, "scope") === "mine" ? str(item, "owner") === me : Boolean(item["spaceOnly"]) && accounts.some((a) => str(a, "owner") === me);
  if (!mine || !atLeast(levelOf(ctx, item), "manage")) return null;
  const at = Math.max(...accounts.map((a) => Number(a["deleted_at"])));
  // restored, used or edited since: somebody wanted it
  return rowsOf(ctx.db.all(`SELECT * FROM vault_history WHERE "itemId" = ?`, id)).some((h) => Number(h["at"]) > at) ? null : at;
}

/** Nobody else holds a share of it and no site's env vars name it. An answer that cannot be had counts as used. */
async function unusedElsewhere(ctx: VaultCtx, item: Row): Promise<boolean> {
  try {
    if (str(item, "scope") === "mine") {
      const r = (await ctx.call("access.shares_of", { resource: { type: "vault_item", id: str(item, "id") } })) as { shares?: { through: string; grant: { subject: { id: string } } }[] };
      if ((r.shares ?? []).some((s) => s.through !== "owner" && s.grant.subject.id !== ctx.principal.id)) return false;
    }
    const handle = bare(str(item, "handle"));
    // a live item with the same handle is the one a site means
    const taken = rowsOf(ctx.db.all(`SELECT * FROM vault_meta`)).some((r) => (r["deleted_at"] === null || r["deleted_at"] === undefined) && bare(str(r, "handle")) === handle);
    return handle === "" || taken || (await sitesNaming(ctx, handle)).length === 0;
  } catch (e) {
    ctx.log.warn("could not tell whether a removed account's key is used", { itemId: str(item, "id"), error: String(e) });
    return false;
  }
}

function person(ctx: VaultCtx): void {
  if (ctx.principal.kind !== "person") throw fail("permission.no_grant", ctx.trace.traceId, { message: "Only the person who added an AI account can see or wipe its old key." });
}

async function leftover(ctx: VaultCtx): Promise<{ itemId: string; name: string; removedAt: number }[]> {
  const out: { itemId: string; name: string; removedAt: number }[] = [];
  for (const itemId of new Set(rowsOf(ctx.db.all(`SELECT * FROM vault_provider`)).map((r) => str(r, "itemId")))) {
    const item = metaOf(ctx, itemId);
    const at = item ? removedAt(ctx, item) : null;
    if (item && at !== null && (await unusedElsewhere(ctx, item))) out.push({ itemId, name: str(item, "name"), removedAt: at });
  }
  return out;
}

export async function leftoverList(ctx: VaultCtx) {
  person(ctx);
  ensure(ctx);
  ensureProviders(ctx);
  return { keys: await leftover(ctx) };
}

/** Wipes only the keys the person was shown and pressed for, and only if every one of them is still unused. The stored value goes; the item and its history stay. */
export async function leftoverWipe(ctx: VaultCtx, input: { itemIds: string[] }) {
  person(ctx);
  ensure(ctx);
  ensureProviders(ctx);
  const can = new Set((await leftover(ctx)).map((k) => k.itemId));
  const changed = () => refuse(ctx, "One of those keys is in use or already gone. Nothing was wiped. Open the Vault page again and retry.");
  if (!input.itemIds.every((id) => can.has(id))) changed();
  // asked again with no wait between this and the erase
  if (!input.itemIds.every((id) => { const item = metaOf(ctx, id); return item !== null && removedAt(ctx, item) !== null; })) changed();
  for (const id of input.itemIds) eraseKey(ctx, id, "");
  return { wiped: new Set(input.itemIds).size };
}
