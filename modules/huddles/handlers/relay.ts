// What the Space's relay asks of the module: is this person still in this huddle, and the secret its credentials are made under.
import { randomBytes } from "node:crypto";
import { isForwarded, isHostOwnService } from "../../../lib/trust.ts";
import { huddleById, partyBy, refuse } from "../projections.ts";
import type { HuddlesCtx } from "../projections.ts";
import { who, live } from "./shared.ts";

/** The relay asks, at each request a device makes to it: is this person still in this huddle? Only the host may ask; it answers yes or no and nothing else. */
export async function relayCheck(ctx: HuddlesCtx, input: { huddleId: string; who: string }) {
  if (!isHostOwnService(ctx.principal) || isForwarded(ctx)) refuse(ctx, "permission.no_grant", "That is for the server.", "system_call");
  const h = huddleById(ctx.db, input.huddleId);
  const p = h && h.state === "live" ? partyBy(ctx.db, h.id, input.who) : undefined;
  return { ok: !!p && p.state === "in" && (p.kind === "person" || p.kind === "outside") && (p.kind !== "outside" || (p.tokenUntil ?? 0) > ctx.now()) };
}


/** The secret the relay's credentials are made under, kept sealed in the Space so a restart does not end a call. Made the first time it is asked for. Only the server asks. */
export async function relaySecret(ctx: HuddlesCtx) {
  if (!isHostOwnService(ctx.principal) || isForwarded(ctx)) refuse(ctx, "permission.no_grant", "That is for the server.", "system_call");
  const row = ctx.db.all('SELECT "sealed" FROM "huddles_relay" WHERE "id" = 1')[0] as { sealed?: string } | undefined;
  if (row?.sealed) return { secret: Buffer.from(ctx.seal.unseal(JSON.parse(row.sealed))).toString("base64") };
  const bytes = new Uint8Array(randomBytes(32));
  ctx.db.run('INSERT OR REPLACE INTO "huddles_relay" ("id", "sealed", "at") VALUES (1, ?, ?)', JSON.stringify(ctx.seal.seal(bytes, "huddles.relay")), ctx.now());
  return { secret: Buffer.from(bytes).toString("base64") };
}

