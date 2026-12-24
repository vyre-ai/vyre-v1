// Which changes of a row a form made, for its history. A form's write is made by a service on the visitor's behalf, so the log names that service. The history names the form instead,
// and keeps doing so after someone corrects the value or the same form is sent again: the times of the visits are kept (review.ts, fromForm) and never replaced.
import type { Tx } from "../../../kernel/src/store/projection.ts";

/** How far a change may lie from what the form wrote and still be part of it. */
const NEAR = 10_000;

/** A test of one change: was it made by a service while a form was writing this record? */
export function formWrites(tx: Tx, type: string, id: string): (actor: string, at: number) => boolean {
  // the table is made with the first value that has a source
  const made = tx.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'records_form_visits'") !== undefined;
  const times = made ? tx.all<{ at: number }>("SELECT at FROM records_form_visits WHERE type = ? AND id = ?", type, id).map((r) => r.at) : [];
  return (actor, at) => actor.startsWith("svc_") && times.some((t) => Math.abs(t - at) <= NEAR);
}
