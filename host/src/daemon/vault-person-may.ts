// What a person themselves may do with a Vault item, as the terminal and engine value seam asks it (seams/team-vault.ts). Read from the current snapshot each time.
import { authorize } from "../../../kernel/src/authorize/index.ts";
import type { AccessSnapshot } from "../../../kernel/src/authorize/index.ts";
import type { HostDb } from "./sqlite.ts";

export function personVaultMay(access: { readonly snap: AccessSnapshot }, db: () => HostDb, now: () => number) {
  return {
    personMayUse: (personId: string, itemId: string, fields: readonly string[]): boolean => {
      try {
        return (
          authorize(access.snap, {
            principal: personId,
            action: { perm: null, level: "use" },
            resource: { type: "vault_item", id: itemId },
            fields,
            now: now(),
          }).effect === "allow"
        );
      } catch {
        return false;
      }
    },
    personMayHave: (personId: string, itemId: string, fields: readonly string[]): boolean => {
      try {
        const may = (perm: "vault.reveal" | null): boolean =>
          authorize(access.snap, { principal: personId, action: { perm, level: "view" }, resource: { type: "vault_item", id: itemId }, fields, now: now() }).effect === "allow";
        const r = db().all(`SELECT "scope", "owner" FROM vault_meta WHERE "id" = ? AND "deleted_at" IS NULL`, itemId)[0] as { scope?: string; owner?: string } | undefined;
        if (!r || !may(null)) return false;
        return r.scope !== "shared" || r.owner === personId || may("vault.reveal");
      } catch {
        return false;
      }
    },
  };
}
