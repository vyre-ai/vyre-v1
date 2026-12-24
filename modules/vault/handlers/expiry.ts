// vault.key_expiry.sweep: a key or token that comes to the end of its time within 24 hours tells its owner, once per item per day. The Vault holds one date for that: the rotation date of an item that has a
// rotation period (last rotated, or created, plus the period). The notice names the item and the time and nothing else; no value is opened. The host starts the sweep at start and it arms itself again each hour.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isHostOwnService } from "../../../lib/trust.ts";
import { denied, ensure, first, newId, num, rowsOf, statements, str } from "../projections.ts";
import type { VaultCtx } from "../projections.ts";

const sql = readFileSync(fileURLToPath(new URL("../migrations/0014_key_expiry.sql", import.meta.url)), "utf8");
const ready = new WeakSet<object>();
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

function ensureTable(ctx: Pick<VaultCtx, "db">): void {
  if (ready.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT "itemId" FROM vault_expiry_notice WHERE "itemId" = ?`, "probe");
  } catch {
    for (const s of statements(sql)) ctx.db.run(s);
  }
  ready.add(ctx.db);
}

/** "in 5 hours", "in 40 minutes": how long is left, in words. */
function left(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 90 ? `in ${m} minutes` : `in ${Math.round(m / 60)} hours`;
}

export async function keyExpirySweep(ctx: VaultCtx): Promise<{ notified: number }> {
  ensure(ctx);
  ensureTable(ctx);
  if (!isHostOwnService(ctx.principal) || (ctx as { forwarded?: boolean }).forwarded === true)
    denied(ctx, "Only the host looks for keys that are about to expire.");
  const now = ctx.now();
  const day = Math.floor(now / DAY);
  let notified = 0;
  for (const r of rowsOf(ctx.db.all(`SELECT * FROM vault_meta`))) {
    const days = r["rotateEveryDays"];
    const owner = str(r, "owner");
    if (r["deleted_at"] != null || typeof days !== "number" || !owner.startsWith("usr_")) continue;
    const x = first(ctx.db.all(`SELECT * FROM vault_item_x WHERE "itemId" = ?`, str(r, "id")));
    const base = num(x, "lastRotatedAt") || num(x, "createdAt");
    if (base <= 0) continue;
    const ends = base + days * DAY;
    if (ends <= now || ends - now > DAY) continue; // not yet in the last day, or already past
    const id = str(r, "id");
    if (first(ctx.db.all(`SELECT "itemId" FROM vault_expiry_notice WHERE "itemId" = ? AND "day" = ?`, id, day)))
      continue;
    ctx.db.run(`INSERT INTO vault_expiry_notice ("id","itemId","day") VALUES (?,?,?)`, newId("ven", now), id, day);
    try {
      await ctx.call("notifications.send", {
        to: owner,
        kind: "vault.key_expiring",
        subject: { type: "vault_item", id },
        title: str(r, "name"),
        data: { title: str(r, "name"), when: left(ends - now) },
        collapseKey: `vault.key_expiring:${id}:${day}`,
      });
      notified++;
    } catch (e) {
      ctx.db.run(`DELETE FROM vault_expiry_notice WHERE "itemId" = ? AND "day" = ?`, id, day); // not told: tried again at the next sweep
      ctx.log.warn("vault.key_expiring not sent", { itemId: id, cls: e instanceof Error ? e.name : "unknown" });
    }
  }
  // arm the next hour, once: a start while one is already armed adds none
  const armed = first(ctx.db.all(`SELECT "at" FROM vault_expiry_armed WHERE "id" = ?`, "sweep"));
  const sched = (ctx as { schedule?: (at: number, cap: string, input: unknown) => Promise<unknown> }).schedule;
  if (sched && (!armed || num(armed, "at") <= now)) {
    ctx.db.run(`DELETE FROM vault_expiry_armed WHERE "id" = ?`, "sweep");
    ctx.db.run(`INSERT INTO vault_expiry_armed ("id","at") VALUES (?,?)`, "sweep", now + HOUR);
    try {
      await sched(now + HOUR, "vault.key_expiry.sweep", {});
    } catch {
      ctx.db.run(`DELETE FROM vault_expiry_armed WHERE "id" = ?`, "sweep"); // the next start arms it
    }
  }
  return { notified };
}
