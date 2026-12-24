// The ledger on the product's own capabilities: runs.activity.list for the day's tasks and runs.steps for the calls inside one.
// Names with no capability behind them (the quick find, a change to a skill) are left out of the maps, so they answer "not available yet"; GAPS.md lists them.
import type { LiveMaps } from "../provider/types.ts";
import type { CallRow, LedgerPage, TaskRow, TaskView, Verdict } from "./queries.ts";

interface Act { runId: string; rootRun: string; kind: string; name?: string; whoKind: string; whoId?: string; whoName?: string; status: string; startedAt: number; updatedAt: number }
interface StepR { step: string; attempt: number; state: string; error?: { code: string; message: string }; startedAt?: number; endedAt?: number }

/** A day such as 2026-12-17, worked out by hand so no clock is read */
function ymd(ts: number): string {
  const z = Math.floor(ts / 86400000) + 719468, era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const hm = (ts: number) => `${String(Math.floor(ts / 3600000) % 24).padStart(2, "0")}:${String(Math.floor(ts / 60000) % 60).padStart(2, "0")}`;
const verdict = (s: string): Verdict => (s === "failed" ? "fail" : s === "stopped" ? "undone" : "ok");

/** The tasks of the day, from runs.activity.list. The newest row's day is called today: no clock is read. */
export function pageOut(answer: unknown): LedgerPage {
  const r = ((answer as { rows?: Act[] } | null)?.rows) ?? [];
  const newest = r[0] ? ymd(r[0].updatedAt) : "";
  const tasks: TaskRow[] = r.map((a) => {
    const day = ymd(a.updatedAt);
    return { id: a.runId, title: a.name || a.kind, who: { id: a.whoId || a.whoKind, name: a.whoName || a.whoKind }, goal: "", worked: a.status === "succeeded" ? 1 : 0, failed: a.status === "failed" ? 1 : 0, undone: a.status === "stopped" ? 1 : 0, when: hm(a.updatedAt), day, today: day === newest };
  });
  return { tasks, checks: [], changes: [] };
}

/** One task: its step log. The title, who and when come from the row the surface already has (the input carries them). */
export function taskOut(answer: unknown, input: unknown): TaskView | null {
  const steps = ((answer as { steps?: StepR[] } | null)?.steps) ?? [];
  const i = input as { id: string; row?: TaskRow | null };
  if (!i.row) return null;
  const rowsOf: CallRow[] = steps.map((s) => ({ t: "call", what: s.step, result: s.error ? s.error.message : s.state, app: "", verdict: verdict(s.state), time: s.startedAt ? hm(s.startedAt) : "" }));
  const f = rowsOf.filter((x) => x.verdict === "fail").length, u = rowsOf.filter((x) => x.verdict === "undone").length, w = rowsOf.length - f - u;
  const r = i.row, status = r.failed ? "failed" : r.undone ? "stopped" : r.worked ? "succeeded" : "running";
  return { id: i.id, title: r.title, who: r.who, when: r.day + " " + r.when, goal: null, heading: "How it turned out", outcome: status === "succeeded" ? "Done." : status === "failed" ? "It failed." : "Not finished: " + status + ".", tally: { worked: w, failed: f, undone: u }, past: null, steps: [{ title: "", who: null, rows: rowsOf }], acts: {}, later: [], last: "" };
}

export const maps: LiveMaps = {
  get: {
    "ledger.page": { cap: "runs.activity.list", input: () => ({ scope: "mine", limit: 200 }), out: pageOut },
    "ledger.task": { cap: "runs.steps", input: (i) => ({ runId: (i as { id: string }).id }), out: taskOut },
  },
};
