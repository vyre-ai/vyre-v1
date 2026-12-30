// Putting a card away: the request is snoozed far off, so it is neither allowed nor denied. The chat keeps one quiet line that brings it back.
import type { HoldView } from "./hold.ts";
import type { Message, RawHold } from "./queries.ts";
import type { CardState } from "./view.ts";
import type { SurfaceCtx } from "../surface.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** The request a card stands for: its task, or the one its open plan opened. */
export const holdOf = (m: Ask): string | undefined => m.task ?? (m.answered ? undefined : m.plan?.task);

/** What the chat holds for a request, once it is known whose it is and whether it was put away. Only the one it waits for sees the cross or the quiet line. */
export function withAway(view: HoldView, raw: RawHold, m: Ask, me: string | undefined, now: number): HoldView {
  if (raw.assigned !== me || view.closed || raw.closed) return view;
  if ((raw.snoozedUntil ?? 0) <= now) return { ...view, mine: true };
  return { ...view, mine: true, closed: true, result: "Put away: " + view.question, again: "away" };
}

export function createPlanHolds(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const stops = new Map<string, () => void>();
  const loads = new Map<string, () => Promise<void>>();
  /** A plan card has its own words: only whose it is and whether it was put away come from the task. */
  const follow = (m: Ask, task: string): void => {
    if (stops.has(task)) return;
    const show = (raw: RawHold | null): void => {
      delete state.checking[task];
      if (alive() && raw) state.holds[task] = withAway({ question: m.question, what: "", to: [], rows: [], ...(raw.closed ? { closed: true } : {}) }, raw, m, state.me, ctx.now());
      if (alive()) repaint();
    };
    const load = (): Promise<void> => ctx.data.get("room.hold", { task }).then((raw) => show(raw as RawHold | null), () => show(null));
    state.checking[task] = true;
    loads.set(task, load);
    stops.set(task, ctx.data.watch("room.hold", { task }, (raw) => show(raw as RawHold | null)));
    void load();
  };
  return {
    follow,
    load: (task: string): (() => Promise<void>) | undefined => loads.get(task),
    stop(): void {
      for (const u of stops.values()) u();
      stops.clear();
    },
  };
}
