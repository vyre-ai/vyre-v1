// The upgraded Space\x27s 30 days on the host side (LICENSING.md, "Upgraded from 1.x"): the one write at the first start of
// this release, and the one reminder to the owner and admins near the end. The rule itself is the kernel\x27s (keeper, origin.ts).
import type { LicenseKeeper } from "../../kernel/src/license/keeper.ts";
import { dayInWords } from "../../kernel/src/license/rule.ts";

/** The part of the Space\x27s database this needs. */
export interface MarkDb {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): void;
  exec(sql: string): void;
}

const MARK = "license:origin";

/**
 * Called on every start; only the first one writes. A Space counts as coming from 1.x when the data folder was last opened
 * by an older release and somebody is in it. The mark is also kept in the database, so removing the license file and the
 * format mark does not start the days again.
 */
export function recordOrigin(o: { db: MarkDb; keeper: Pick<LicenseKeeper, "cameFrom" | "now">; openedByOlder: boolean; people: number }): void {
  o.db.exec(`CREATE TABLE IF NOT EXISTS host_passes ("key" TEXT PRIMARY KEY, "at" INTEGER)`);
  const marked = o.db.all(`SELECT 1 FROM host_passes WHERE "key" = ?`, MARK).length > 0;
  o.keeper.cameFrom(!marked && o.openedByOlder && o.people > 0);
  if (!marked) o.db.run(`INSERT INTO host_passes ("key", "at") VALUES (?, ?)`, MARK, o.keeper.now());
}

/** Once, 7 days before the end: a line for each owner and admin. Kept due until every one of them was told. */
export async function remindUpgrade(o: {
  keeper: Pick<LicenseKeeper, "upgradeReminder" | "upgradeReminded">;
  admins: () => readonly string[];
  call: (cap: string, input: Record<string, unknown>) => Promise<unknown>;
}): Promise<void> {
  const end = o.keeper.upgradeReminder();
  if (end === null) return;
  const to = o.admins();
  if (to.length === 0) return;
  const title = `Enter your Vyre license code by ${dayInWords(end)}`;
  const body = "After that day agents and automations stop until a code is entered. It goes in Settings, under General.";
  for (const id of to) await o.call("notifications.send", { to: id, kind: "license.reminder", title, body, data: { title }, collapseKey: "license.upgrade" });
  o.keeper.upgradeReminded();
}
