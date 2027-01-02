// How long a person holds an ask before it counts as a yes (team/v1/think/asks.md, "How long to hold"): 5 seconds, or their own seconds for one action: never under 3, and no longest.
import { clean, raise } from "../projections.ts";
import type { GateCtx } from "../projections.ts";

type In = { cap: string; seconds?: number };

export const HOLD_MIN_SECONDS = 3;
const HOLD_DEFAULT_SECONDS = 5;
const me = (ctx: GateCtx): string => ctx.actingFor ?? ctx.principal.id;

export function holdSeconds(ctx: GateCtx, person: string, capName: string): number {
  const [own] = ctx.db.all("SELECT seconds FROM gate_hold_times WHERE person = ? AND cap = ?", person, capName) as unknown as { seconds: number }[];
  return own?.seconds ?? HOLD_DEFAULT_SECONDS;
}

/** The seconds as this person set them; with no number the action goes back to its default. */
export async function holdTimeSet(ctx: GateCtx, input: In): Promise<unknown> {
  if (input.seconds === undefined) ctx.db.run("DELETE FROM gate_hold_times WHERE person = ? AND cap = ?", me(ctx), input.cap);
  else {
    if (!(input.seconds >= HOLD_MIN_SECONDS)) raise(ctx, "validation.bad_input", `A hold is never under ${HOLD_MIN_SECONDS} seconds.`, { field: "seconds" });
    ctx.db.run(
      "INSERT INTO gate_hold_times (person, cap, seconds, at) VALUES (?, ?, ?, ?) ON CONFLICT (person, cap) DO UPDATE SET seconds = excluded.seconds, at = excluded.at",
      me(ctx),
      input.cap,
      input.seconds,
      ctx.now(),
    );
  }
  return { ok: true };
}

export async function holdTimeList(ctx: GateCtx): Promise<unknown> {
  const rows = ctx.db.all("SELECT cap, seconds, at FROM gate_hold_times WHERE person = ? ORDER BY cap", me(ctx)) as unknown as { cap: string; seconds: number; at: number }[];
  return { times: rows.map((r) => clean({ cap: r.cap, seconds: r.seconds, setAt: r.at })) };
}
