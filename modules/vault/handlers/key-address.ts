// A saved key is only ever sent where it was entered for. Two halves: an edit that changes where an item points must bring the key again, and a key whose address was changed another way is not sent.
import { first, str } from "../projections.ts";
import type { Row, VaultCtx } from "../projections.ts";

/** Fields that say where an item's secret is sent. */
const TARGETS = /^(address|url|website|site|uri|host|server|endpoint|domain|origin|base_?uri|auth_?host)$|url$|_host$/i;

interface F {
  key: string;
  value: string;
  secret?: boolean;
}

/** The server a value names: another path on the same one is the same place, another scheme, host or port is not. */
function place(value: string | undefined): string {
  const v = (value ?? "").trim();
  if (v === "") return "";
  try {
    const u = new URL(v);
    return u.host ? `${u.protocol}//${u.host.toLowerCase()}` : v.toLowerCase();
  } catch {
    return v.toLowerCase();
  }
}

const valueOf = (fields: readonly F[], key: string) => fields.find((f) => f.key === key)?.value;

/** Every target an item names, by field name in any case, as one line to compare. */
const targetsOf = (fields: readonly F[]) =>
  fields
    .filter((f) => TARGETS.test(f.key))
    .map((f) => `${f.key.toLowerCase()} ${place(f.value)}`)
    .sort()
    .join("\n");

/** True when an edit points the item somewhere else and would take an already saved secret along. */
export function keyWouldTravel(have: readonly F[], next: readonly F[], given: readonly F[], removed: readonly string[]) {
  if (targetsOf(have) === targetsOf(next)) return false;
  return have.some((f) => f.secret === true && !removed.includes(f.key) && !given.some((g) => g.key === f.key));
}

/** The address an AI account's key was entered for follows the item when the key is entered again. */
export function followAddress(ctx: VaultCtx, itemId: string, next: readonly F[]): void {
  const address = valueOf(next, "address")?.trim();
  for (const p of accountsOf(ctx, itemId)) {
    ctx.db.run(`DELETE FROM vault_provider_extra WHERE "providerId" = ?`, p);
    if (address) ctx.db.run(`INSERT INTO vault_provider_extra ("providerId", "address") VALUES (?, ?)`, p, address);
  }
}

function accountsOf(ctx: VaultCtx, itemId: string): string[] {
  try {
    const rows = ctx.db.all(`SELECT "id" FROM vault_provider WHERE "itemId" = ?`, itemId);
    return (rows as Row[]).map((r) => str(r, "id"));
  } catch {
    return []; // no AI account was ever added here, so there is no table to follow
  }
}

/** True when an AI account's item now points somewhere other than where its key was entered for. */
export function addressMoved(ctx: VaultCtx, itemId: string, fields: readonly F[]): boolean {
  const now = place(valueOf(fields, "address"));
  return accountsOf(ctx, itemId).some((p) => {
    const then = first(ctx.db.all(`SELECT "address" FROM vault_provider_extra WHERE "providerId" = ?`, p));
    return place(then ? str(then, "address") : undefined) !== now;
  });
}

export const MOVED = "The address changed since this key was entered. Enter the key again.";
