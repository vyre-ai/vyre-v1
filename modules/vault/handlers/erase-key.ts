// Removing an AI account also removes its key (ticket 751): the item goes to Trash with its history, and the locked value is erased here, so bringing the item back cannot bring the key back.
// Move to Trash on its own never comes here. An item another account still uses is left alone.
import type { VaultCtx } from "../projections.ts";

/** Whether an account other than this one, not removed, still opens the item. */
export function usedByAnother(ctx: VaultCtx, itemId: string, providerId: string): boolean {
  return ctx.db
    .all(`SELECT * FROM vault_provider WHERE "itemId" = ?`, itemId)
    .some((r) => {
      const p = r as Record<string, unknown>;
      return p["id"] !== providerId && (p["deleted_at"] === null || p["deleted_at"] === undefined);
    });
}

/** Erase the item's stored value, unless another account still uses it. The item's row and history stay. */
export function eraseKey(ctx: VaultCtx, itemId: string, providerId: string): void {
  if (usedByAnother(ctx, itemId, providerId)) return;
  ctx.db.run(`DELETE FROM vault_secret WHERE "itemId" = ?`, itemId);
}
