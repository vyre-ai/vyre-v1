// The spaces module's host drivers (rulings 31 and 32): what space administration needs and a module cannot know (modules/spaces/handlers/extra/core.ts, SpaceAdminDrivers).
//   owner, fingerprint, isMember   read from the access projection and the identity tables
//   transferOwner                  the new Owner and the old one an Admin, through the access module as the host
// Address changes verify DNS and apply the managed host driver before the module records a new profile.
// DECISION: deleting a Space is refused over HTTP (internal.unavailable). A Space is removed on its server with the command line, where the person is at the machine and the data directory is theirs to remove.
// DECISION: the Space key fingerprint is a placeholder (identity.ensure_space). The server holds no Space key, the admin's device wraps it, so the fingerprint a join page shows is derived from the Space id
//   until a device sets the real one; devices must not pin it.
import type { AccessSnapshot } from "../../../kernel/src/authorize/snapshot.ts";
import { fail } from "../routes/errors.ts";

export interface SpaceAdminDeps {
  access(): AccessSnapshot;
  owner(): string;
  space: string;
  db: { all(sql: string, ...args: unknown[]): unknown[] };
  /** run a capability as the host */
  system(cap: string, input: unknown): Promise<unknown>;
  headSeq(): number;
  changeAddress?(mode: "relay" | "own_domain", host: string | null): Promise<void>;
  address?(): { mode: "relay" | "own_domain"; host?: string } | undefined;
  addresses?(): string[];
}

export function createSpaceAdmin(d: SpaceAdminDeps) {
  const none = "0".repeat(32);
  return {
    owner: async () => d.owner(),
    async fingerprint() {
      try {
        const r = d.db.all("SELECT fingerprint FROM identity_space WHERE id = ?", d.space)[0] as
          | { fingerprint?: string }
          | undefined;
        if (r?.fingerprint) return r.fingerprint;
      } catch {
        /* identity has no Space row yet */
      }
      return "0000 0000 0000 0000";
    },
    isMember: async (personId: string) => {
      const p = d.access().principal(personId);
      return p?.kind === "person" && p.status === "active";
    },
    async transferOwner(from: string, to: string) {
      if (
        from !== d.owner() ||
        from === to ||
        d.access().principal(to)?.status !== "active" ||
        d.access().principal(to)?.kind !== "person"
      )
        throw fail("validation.precondition_failed", none, {
          message: "Ownership changed or the selected person is no longer active. Refresh and try again.",
        });
      // The caller emits one ownership event; its projection changes owner and both role assignments together.
      return { epoch: d.headSeq() };
    },
    address: async () => d.address?.(),
    addresses: async () => d.addresses?.() ?? [],
    /** The owner's own zone (their profile), the Space's first time zone until an admin sets one. */
    async ownerTimezone(): Promise<string | undefined> {
      try {
        return ((await d.system("settings.public_of", { personId: d.owner() })) as { timezone?: string } | null)
          ?.timezone;
      } catch {
        return undefined;
      }
    },
    async applyAddress(mode: "relay" | "own_domain", host: string | null) {
      if (!d.changeAddress)
        throw fail("internal.unavailable", none, {
          message: "The server has no network driver configured. No address changed.",
        });
      await d.changeAddress(mode, host);
    },
    async deleteSpace(): Promise<void> {
      throw fail("internal.unavailable", none, {
        message: "A Space is deleted on its server with the command line, not from the app.",
      });
    },
  };
}
