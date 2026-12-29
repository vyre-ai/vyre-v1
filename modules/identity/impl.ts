// Identity module (lane L7a). The manifest stays `stub` until the lead regenerates the registry with status live (needs gen, which only CI runs).
import { handlers } from "./handlers/index.ts";
import { claimIssue } from "./handlers/claim.ts";
import { carrySignIn, carryUse } from "./handlers/carry.ts";
import { configureSessionTokens, sessionOfToken } from "./projections.ts";
import type { IdentityCtx } from "./projections.ts";

export { handlers, sessionOfToken };
/** The host hands identity its session-token seam (mint a gateway token for a devices session, end a session at the gateway) through this setter at boot. */
export const hostSeams = { setSessionTokens: configureSessionTokens };
export const projections = {};
export const codecs = {};

/** A name that is the Space's own: not empty and never an id (spc_...). */
const ownName = (name: string): boolean => name !== "" && name.slice(0, 4).toLowerCase() !== "spc_";

/** What a removed member's username becomes: nothing a person can type, so the name is free for the next invite (Larkin, 30 Nov: a removed member's username stayed taken and five joins failed). */
export const removedName = (personId: string): string => `~removed-${personId.toLowerCase()}`;

/**
 * Every removed person's username is free, also for a person removed before the consumer below existed (it starts at the end of the log, so an older removal never reaches it: Larkin's "ivan", removed
 * on 1 Dec, kept its name after the update). Read from access, so the Space's own word on who is removed decides; a person who is only suspended is left alone. Safe to run again.
 */
export async function freeRemovedUsernames(ctx: {
  db: { run(sql: string, ...a: unknown[]): unknown };
  call(cap: string, input: unknown): Promise<unknown>;
}): Promise<string[]> {
  const freed: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 40; page++) {
    const got = (await ctx.call("access.principals.list", {
      kind: "person",
      status: "removed",
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })) as { principals?: Array<{ id?: unknown }>; next?: string };
    for (const p of got.principals ?? []) {
      if (typeof p.id !== "string" || p.id === "") continue;
      ctx.db.run(
        `UPDATE identity_accounts SET username = ? WHERE person_id = ? AND username NOT LIKE '~removed-%'`,
        removedName(p.id),
        p.id,
      );
      freed.push(p.id);
    }
    if (!got.next) break;
    cursor = got.next;
  }
  return freed;
}

/** At boot and hourly: the names of people removed before this build are freed too. */
export const periodic = {
  "identity.free_removed_names": {
    everyMs: 60 * 60_000,
    immediate: true,
    run: (ctx: Parameters<typeof freeRemovedUsernames>[0]): Promise<string[]> => freeRemovedUsernames(ctx),
  },
};

export const consumers = {
  /**
   * A member was removed (the plan applied, the sessions ended): their username is free again. The account row stays, with the person id every audit line and file owner points at, under a name no one can
   * type; a person who is only suspended keeps their username, since they can be brought back.
   */
  "identity.free_username": {
    on: ["member.removed"],
    run(ctx: { db: { run(sql: string, ...a: unknown[]): unknown } }, event: { payload: { personId?: unknown } }): void {
      const id = event.payload.personId;
      if (typeof id !== "string" || id === "") return;
      ctx.db.run(
        `UPDATE identity_accounts SET username = ? WHERE person_id = ? AND username NOT LIKE '~removed-%'`,
        removedName(id),
        id,
      );
    },
  },
  /**
   * The sign-in page names the Space by what it is called now (3 Nov: the owner named the Space in setup and every sign-in page went on showing its id until the server restarted, because the row
   * sign-in options reads was refreshed only at boot). A rename is copied here when it is committed; the profile is the spaces module's, read through spaces.get.
   */
  "identity.space_name": {
    on: ["space.updated"],
    async run(
      ctx: {
        space: string;
        db: { run(sql: string, ...a: unknown[]): unknown };
        call(cap: string, input: unknown): Promise<unknown>;
      },
      event: { payload: { fields?: unknown } },
    ): Promise<void> {
      if (!Array.isArray(event.payload.fields) || !event.payload.fields.includes("name")) return;
      const name = String(
        ((await ctx.call("spaces.get", {})) as { space?: { name?: unknown } }).space?.name ?? "",
      ).trim();
      if (ownName(name)) ctx.db.run(`UPDATE identity_space SET name = ? WHERE id = ?`, name, ctx.space);
    },
  },
};

/**
 * The Space row sign-in options and the join page read (name, fingerprint, which sign-in methods are on), made once at boot by the host. The fingerprint is the Space key's; the server holds no Space key
 * (the admin's device wraps it), so until a device sets it this is a stable placeholder derived from the Space id, which devices must not pin.
 * DECISION: the fingerprint is a placeholder (see host/src/seams/spaceadmin.ts).
 */
export const hostCalls = {
  /** rc.17: a sign-in from another Space's web page makes a carry token, never a session (handlers/carry.ts; the host's carry door is its only caller) */
  "identity.carry_sign_in": (ctx: unknown, i: { username: string; password: string; totp?: string; origin: string; source: string }) =>
    carrySignIn(ctx as IdentityCtx, i),
  "identity.carry_use": (ctx: unknown, i: { token: string; origin: string; op: "keys_get" | "whoami" | "sign_out" }) =>
    carryUse(ctx as IdentityCtx, i),
  /** ruling 71: a fresh one-time claim link for an owner who has no account yet (null once they have one) */
  "identity.claim_issue": (ctx: unknown, i: { personId: string }): { code: string; expiresAt: number } | null =>
    claimIssue(ctx as IdentityCtx, i),
  "identity.ensure_space": (
    ctx: { space: string; db: { run(sql: string, ...a: unknown[]): unknown } },
    i: { name: string; github: boolean },
  ): void => {
    ctx.db.run(
      `CREATE TABLE IF NOT EXISTS "identity_space" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "logo_file_id" TEXT, "fingerprint" TEXT NOT NULL, "github" INTEGER NOT NULL DEFAULT 0, "second_factor_required" INTEGER NOT NULL DEFAULT 0, "sso_json" TEXT NOT NULL DEFAULT '[]')`,
    );
    let h = 0x811c9dc5;
    const hex = Array.from(ctx.space)
      .map((c) => {
        h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
        return h.toString(16).padStart(8, "0");
      })
      .join("")
      .slice(-16)
      .padStart(16, "0");
    // the name is the Space's own, refreshed at each boot (a rename since, or a row first made with only the id); an id never replaces a name the row already has
    ctx.db.run(
      `INSERT OR IGNORE INTO identity_space (id, name, logo_file_id, fingerprint, github, second_factor_required, sso_json) VALUES (?, ?, NULL, ?, ?, 0, '[]') ON CONFLICT(id) DO UPDATE SET github = excluded.github, name = CASE WHEN excluded.name <> '' AND lower(substr(excluded.name, 1, 4)) <> 'spc_' THEN excluded.name ELSE identity_space.name END`,
      ctx.space,
      i.name,
      hex.replace(/(.{4})(?=.)/g, "$1 "),
      i.github ? 1 : 0,
    );
  },
  /** whether the server has a GitHub app now (the environment's, or the one an admin saved in the app) */
  "identity.set_github": (
    ctx: { space: string; db: { run(sql: string, ...a: unknown[]): unknown } },
    i: { on: boolean },
  ): void => {
    try {
      ctx.db.run(`UPDATE identity_space SET github = ? WHERE id = ?`, i.on ? 1 : 0, ctx.space);
    } catch {
      /* the Space row is made at boot */
    }
  },
};
