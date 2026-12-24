// How many times in a row an automation failed as it is now. A run that works, or a change to it, starts the count again.
import type { Automation, Db } from "./projections.ts";

export function failuresInRow(db: Db, a: Pick<Automation, "id" | "version">): number {
  const row = db.all("SELECT version, failures FROM automations_trouble WHERE automation_id = ?", a.id)[0] as
    | { version: number; failures: number }
    | undefined;
  return row?.version === a.version ? row.failures : 0;
}
