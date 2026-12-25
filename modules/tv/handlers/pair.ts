// The code on the screen. A TV with no sign-in asks for a code and a key of its own; an admin types the code; the key then lets that TV look, and only look, until Stop.
import { ensure, raise, requireAdmin, requireAdminPress } from "../projections.ts";
import type { TvCtx } from "../projections.ts";
import { isHostService } from "../../../lib/trust.ts";
import { tvService } from "../../../lib/tv-service.ts";
import { shareLists } from "./lists.ts";

/** How long a code on a TV can be typed. */
const CODE_MS = 5 * 60_000;
/** TVs waiting at once. A TV's address is open to anybody, so the list has an end. */
const WAITING = 30;
/** No I or O: they are read as 1 and 0 from across a room. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const hash = async (s: string): Promise<string> =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/** Forget the codes nobody typed in time. */
function sweep(ctx: TvCtx): void {
  ensure(ctx.db);
  ctx.db.run("DELETE FROM tv_screen WHERE paired_by IS NULL AND made <= ?", ctx.now() - CODE_MS);
}
function onlyHost(ctx: TvCtx): void {
  if (!isHostService(ctx.principal)) raise(ctx, "permission.no_grant", "This is for the TV itself.");
  sweep(ctx);
}
const changed = (ctx: TvCtx, id: string): void => void ctx.emit("tv.changed", id, { id });

export async function code(ctx: TvCtx, input: { from?: string }) {
  onlyHost(ctx);
  const open = ctx.db.all(
    "SELECT id, code, house FROM tv_screen WHERE paired_by IS NULL ORDER BY made, rowid",
  ) as Array<{
    id: string;
    code: string;
    house: string;
  }>;
  // a full list never turns a TV away: whoever holds the most places gives up their oldest
  if (open.length >= WAITING) {
    const held = new Map<string, number>();
    // `house` begins with the customer's whole range, so many blocks of addresses still count as one
    const range = (house: string): string => house.slice(0, 32);
    for (const r of open) held.set(range(r.house), (held.get(range(r.house)) ?? 0) + 1);
    const most = Math.max(...held.values());
    ctx.db.run("DELETE FROM tv_screen WHERE id = ?", open.find((r) => held.get(range(r.house)) === most)!.id);
  }
  const taken = new Set(open.map((r) => r.code));
  let shown: string;
  let kept: string;
  do {
    shown = [...random(4)].map((b) => LETTERS[b % LETTERS.length]).join("");
    kept = await hash(shown);
  } while (taken.has(kept));
  const secret = hex(random(32));
  ctx.db.run(
    "INSERT INTO tv_screen (id, code, secret, made, house) VALUES (?, ?, ?, ?, ?)",
    `tvp_${crypto.randomUUID()}`,
    kept,
    await hash(secret),
    ctx.now(),
    input.from ?? "",
  );
  return { code: shown, secret };
}

export async function pair(ctx: TvCtx, input: { code: string }) {
  requireAdminPress(ctx);
  sweep(ctx);
  const typed = await hash(input.code.trim().toUpperCase());
  const [row] = ctx.db.all("SELECT id FROM tv_screen WHERE code = ? AND paired_by IS NULL", typed) as Array<{
    id: string;
  }>;
  if (!row)
    return raise(ctx, "validation.not_found", "That code is not on any TV. Read it again, or start the TV again.");
  // the code is spent: it is wiped as the TV is let in
  ctx.db.run(
    "UPDATE tv_screen SET code = '', paired_by = ?, paired_at = ? WHERE id = ?",
    ctx.principal.id,
    ctx.now(),
    row.id,
  );
  ctx.emit("tv.paired", row.id, { id: row.id });
  await shareLists(ctx, [row.id]);
  changed(ctx, row.id);
  return { id: row.id };
}

export async function screen(ctx: TvCtx, input: { secret: string }) {
  onlyHost(ctx);
  const [row] = ctx.db.all("SELECT id, paired_by FROM tv_screen WHERE secret = ?", await hash(input.secret)) as Array<{
    id: string;
    paired_by: string | null;
  }>;
  if (!row) return { state: "off" as const };
  if (!row.paired_by) return { state: "waiting" as const };
  // whoever let it in is asked about again every time: a TV does not outlive their right to show it
  const still = ctx.mayAll?.(
    [row.paired_by],
    { perm: "policy.manage", level: "manage" },
    { type: "space", id: ctx.space },
  );
  return still === true
    ? { state: "on" as const, by: row.paired_by, as: tvService(row.id) }
    : { state: "off" as const };
}

export async function screens(ctx: TvCtx) {
  await requireAdmin(ctx);
  sweep(ctx);
  const rows = ctx.db.all(
    "SELECT id, paired_at FROM tv_screen WHERE paired_by IS NOT NULL ORDER BY paired_at, id",
  ) as Array<{
    id: string;
    paired_at: number;
  }>;
  return { screens: rows.map((r) => ({ id: r.id, since: r.paired_at })) };
}

export async function stop(ctx: TvCtx, input: { id: string }) {
  await requireAdmin(ctx);
  ensure(ctx.db);
  if (!ctx.db.all("SELECT 1 FROM tv_screen WHERE id = ? AND paired_by IS NOT NULL", input.id).length)
    return raise(ctx, "validation.not_found", "That TV is already off.");
  ctx.db.run("DELETE FROM tv_screen WHERE id = ?", input.id);
  // Only a person's press changes what a TV may read. After an agent stops one, the row above is gone, so nothing answers to that TV's grants.
  if (ctx.principal.kind !== "agent") await ctx.call("access.tv_lists", { screenId: input.id, lists: [] });
  ctx.emit("tv.stopped", input.id, { id: input.id });
  changed(ctx, input.id);
  return { ok: true };
}
