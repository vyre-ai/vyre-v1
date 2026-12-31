// Setting a card aside: neither a yes nor a no. The chat keeps one quiet line that brings it back, and the agent does not ask again on its own.
import type { AskTask } from "./ask-task.ts";
import type { HoldView } from "./hold.ts";
import type { Message, RawHold } from "./queries.ts";
import { iconButton, type CardState } from "./view.ts";
import type { VNode } from "./vnode.ts";
import type { SurfaceCtx } from "../surface.ts";

type Ask = Extract<Message, { k: "ask" }>;

/** The request a card stands for: its task, or the one its open plan or question opened. */
export const holdOf = (m: Ask): string | undefined => m.task ?? (m.answered ? undefined : (m.plan?.task ?? m.q?.task));

const aside = (view: HoldView): HoldView => ({ ...view, mine: true, closed: true, result: "Set aside: " + view.question, again: "away" });

/** The same for a key, a service or access: `name` is what the quiet line calls it. */
export function withTask(view: HoldView, n: AskTask, name: string): HoldView {
  if (!n.task) return view;
  return n.aside ? aside({ question: name, what: "", to: [], rows: [], asked: n.task }) : { ...view, mine: true, asked: n.task };
}

/** The cross on every card this person can set aside. A question without a task can be put down too: the block itself keeps it. */
export const crossOf = (s: CardState, a: Ask): VNode | null =>
  s.holds[holdOf(a) ?? ""]?.mine || (a.q && !a.q.task) ? iconButton("qaway", "Set aside", "close", { cls: "qaway", data: { id: a.id } }) : null;

/** What the chat holds for a request, once it is known whose it is and whether it was put away. Only the one it waits for sees the cross or the quiet line. */
export function withAway(view: HoldView, raw: RawHold, m: Ask, me: string | undefined, now: number): HoldView {
  if (raw.assigned !== me || raw.shared || view.closed || raw.closed) return view;
  if ((raw.snoozedUntil ?? 0) <= now) return { ...view, mine: true };
  return aside(view);
}

export function createPlanHolds(ctx: SurfaceCtx, state: CardState, repaint: () => void, alive: () => boolean) {
  const stops = new Map<string, () => void>();
  const loads = new Map<string, () => Promise<void>>();
  /** A plan or a question has its own words: only whose it is and whether it was put away come from the task. */
  const follow = (m: Ask, task: string): void => {
    if (stops.has(task)) return;
    const show = (raw: RawHold | null): void => {
      delete state.checking[task];
      // a question is over when its block says so, with the answer on it
      if (alive() && raw) state.holds[task] = withAway({ question: m.question, what: "", to: [], rows: [], ...(raw.closed && !m.q ? { closed: true } : {}) }, raw, m, state.me, ctx.now());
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
