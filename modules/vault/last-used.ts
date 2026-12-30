// Who may see when a key was last used. On a shared key that is company spending information (lead ruling, 30 Dec 2026): admins, the person who saved it, and agents working for one of them.
// For everyone else the date is left out, not emptied. An own (Mine) key is unchanged.
import type { Row, VaultCtx } from "./projections.ts";

export function seesUse(ctx: VaultCtx, r: Row): boolean {
  if (r["scope"] !== "shared") return true;
  // the person behind the call: an agent's turn, or an admin previewing as somebody else, is judged as that person
  const who = ctx.actingFor ?? (ctx.principal.kind === "person" ? ctx.principal.id : undefined);
  // the server's own call has nobody behind it; an agent with nobody behind it is told nothing
  if (who === undefined) return ctx.principal.kind !== "agent";
  return r["owner"] === who || ctx.inSeat?.({ kind: "role", id: "rol_admin" }, who) === true;
}
