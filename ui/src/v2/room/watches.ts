// What the room listens to for one open thread: the turns being written (the stream), the live turns read, the thread's messages, the thread list, and a gentle re-read on the host's clock for
// a runtime that is not told of every change (a reply that has arrived must show without a reload). One that is told looks once more after opening, for what came while the page was still
// connecting, and then only after the helpers while something works. Returns what to call to stop listening.
import type { SurfaceCtx } from "../surface.ts";
import type { Crew } from "./queries.ts";

export const POLL_MS = 4000;
/** How often the open chat says it is on screen. */
export const VIEWING_MS = 30_000;

export interface Heard {
  frame(f: unknown): void;
  live(t: { by: string; text: string } | undefined): void;
  view(v: unknown): void;
  crew(c: Crew | null): void;
  /** something is working here: the helpers are asked for again at each tick */
  busy(): boolean;
  threads(v: unknown[]): void;
  /** a guest is never told who is helping: the server refuses it, so it is not asked */
  guest: boolean;
}

export function watchThread(ctx: SurfaceCtx, list: { name: string; input: unknown }, id: string, ok: () => boolean, h: Heard): (() => void)[] {
  const stream = ctx.data.stream("session.turns", { thread: id }, { frame: (f) => ok() && h.frame(f), state: () => undefined });
  const live = (v: unknown): void => h.live(Array.isArray(v) ? (v[0] as { by: string; text: string } | undefined) : undefined);
  const crew = (c: unknown): void => {
    if (ok()) h.crew((c ?? null) as Crew | null);
  };
  const readCrew = (): Promise<void> => (h.guest ? Promise.resolve() : ctx.data.get("room.crew", { thread: id }).then(crew, () => undefined));
  void readCrew();
  let stopped = false;
  let cancel = (): void => undefined;
  let looked = false;
  const tick = (): void => {
    cancel = ctx.later(POLL_MS, () => {
      if (stopped || !ok()) return;
      if (looked && ctx.data.follows) {
        if (h.busy()) void readCrew();
        tick();
        return;
      }
      looked = true;
      void Promise.all([ctx.data.get("room.thread", { thread: id }).catch(() => null), ctx.data.get("room.live", { thread: id }).catch(() => null)]).then(([v, l]) => {
        if (stopped || !ok()) return;
        if (v) h.view(v);
        if (l) live(l);
        if (h.busy()) void readCrew();
        tick();
      });
    });
  };
  tick();
  // only while somebody can see it: a hidden window has nothing "here"
  let still = (): void => undefined;
  const viewing = (): void => {
    if (stopped || !ok() || h.guest) return;
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState !== "hidden") void ctx.data.act("room.viewing", { thread: id }).catch(() => null); // standard-ok: unsaid, the agent is told to say "press the name"
    still = ctx.later(VIEWING_MS, viewing);
  };
  viewing();
  return [
    () => stream.close(),
    ctx.data.watch("room.live", { thread: id }, (v) => ok() && live(v)),
    ...(h.guest ? [] : [ctx.data.watch("room.crew", { thread: id }, crew)]),
    ctx.data.watch("room.thread", { thread: id }, (v) => ok() && h.view(v)),
    ctx.data.watch(list.name, list.input, (v) => ok() && Array.isArray(v) && h.threads(v)),
    () => {
      stopped = true;
      cancel();
      still();
    },
  ];
}
