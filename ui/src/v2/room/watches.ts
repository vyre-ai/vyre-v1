// What the room listens to for one open thread: the turns being written (the stream), the live turns read, the thread's messages, the thread list, and a gentle re-read on the host's clock for
// a runtime that is not told of every change (a reply that has arrived must show without a reload). One that is told looks once more after opening, for what came while the page was still
// connecting, and then only after the helpers while something works and after a reply shown as being written. Returns what to call to stop listening.
import { VIEWING_MS, keepViewing } from "./opened.ts";
import { ifShut, isShut } from "../provider/shut.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Crew, Running } from "./queries.ts";
import type { Under } from "./under.ts";
import type { WorkTruth } from "./work-truth.ts";
import { truthOf } from "./work-truth.ts";
import { lostOnTheWay } from "../provider/lost.ts";
import type { DataError } from "../provider/types.ts";

export const POLL_MS = 4000;
/** How often the open chat says it is on screen. */
export { VIEWING_MS };

export interface Heard {
  frame(f: unknown): void;
  /** everyone the server says is writing */
  live(all: { by: string; text: string }[]): void;
  /** the same for the replies under this chat's messages, each with its thread */
  under?(all: Under[]): void;
  view(v: unknown): void;
  crew(c: Crew | null): void;
  running(all: Running[]): void;
  /** what the log says about the work of the chat (engine.work.view) */
  work?(w: WorkTruth | null): void;
  /** true when the server could not be reached: nothing here is known to be running */
  away?(v: boolean): void;
  /** something is working here: the helpers are asked for again at each tick */
  busy(): boolean;
  threads(v: unknown[]): void;
  /** a guest is never told who is helping: the server refuses it, so it is not asked */
  guest: boolean;
  /** the server no longer lets this person read the chat */
  shut(): void;
}

export function watchThread(ctx: SurfaceCtx, list: { name: string; input: unknown }, id: string, ok: () => boolean, h: Heard): (() => void)[] {
  // these stand before the stream: it can hand over what it kept, an end too, before it returns
  let stopped = false;
  // the work is read from the log; a read that never arrives, or a stream that falls, means the server is not there now
  let away = false;
  const noteAway = (v: boolean): void => {
    if (away === v) return;
    away = v;
    h.away?.(v);
  };
  const readWork = (): Promise<void> =>
    h.guest
      ? Promise.resolve()
      : ctx.data.get("room.work", { thread: id }).then(
          (w) => {
            if (stopped || !ok()) return;
            noteAway(false);
            h.work?.(truthOf(w));
          },
          (e: unknown) => {
            if (!stopped && ok() && lostOnTheWay(e as DataError)) noteAway(true);
          },
        );
  const readRunning = (): Promise<void> => (h.guest ? Promise.resolve() : ctx.data.get("room.running", { thread: id }).then((r) => void (!stopped && ok() && h.running((r ?? []) as Running[])), () => undefined));
  const stream = ctx.data.stream("session.turns", { thread: id }, {
    frame: (f) => {
      if (!ok()) return;
      h.frame(f);
      if ((f as { type?: string } | null)?.type === "end") {
        void readRunning();
        void readWork();
      }
    },
    state: (st) => {
      if (stopped || !ok()) return;
      if (st === "reconnecting") noteAway(true);
      else if (st === "open" && away) {
        noteAway(false);
        void readWork();
      }
    },
  });
  // somebody is shown as writing: the reply can end without this page being told, so that is asked again at each tick
  let writing = false;
  const live = (v: unknown): void => {
    const all = Array.isArray(v) ? (v as { by: string; text: string; thread?: string }[]) : [];
    writing = all.length > 0;
    // a turn that names the open chat itself is its own work, not work in the replies
    h.live(all.filter((t) => !t.thread || t.thread === id));
    h.under?.(all.flatMap((t) => (t.thread && t.thread !== id ? [{ ...t, thread: t.thread }] : [])));
  };
  const crew = (c: unknown): void => {
    if (ok()) h.crew((c ?? null) as Crew | null);
  };
  const readCrew = (): Promise<void> => (h.guest ? Promise.resolve() : ctx.data.get("room.crew", { thread: id }).then(crew, () => undefined));
  void readCrew();
  let cancel = (): void => undefined;
  let looked = false;
  void readRunning();
  void readWork();
  const refused = (e: unknown): void =>
    ifShut(e, () => ctx.data.get("room.thread", { thread: id }), () => {
      if (!stopped && ok()) h.shut();
    });
  const tick = (): void => {
    cancel = ctx.later(POLL_MS, () => {
      if (stopped || !ok()) return;
      if (looked && ctx.data.follows) {
        if (h.busy()) void Promise.all([readCrew(), readRunning(), readWork()]);
        if (writing) void ctx.data.get("room.live", { thread: id, replies: true }).then((l) => !stopped && ok() && l && live(l), refused);
        tick();
        return;
      }
      looked = true;
      void Promise.all([ctx.data.get("room.thread", { thread: id }).catch(() => null), ctx.data.get("room.live", { thread: id, replies: true }).catch(() => null)]).then(([v, l]) => {
        if (stopped || !ok()) return;
        if (v) h.view(v);
        if (l) live(l);
        if (h.busy()) void Promise.all([readCrew(), readRunning(), readWork()]);
        tick();
      });
    });
  };
  tick();
  const still = h.guest ? (): void => undefined : keepViewing(async () => { if (ok()) await ctx.data.act("room.viewing", { thread: id, ...(ctx.onScreen ? { beside: ctx.onScreen.list() } : {}) }).catch(refused); }, (ms, fn) => ctx.later(ms, fn), ctx.onScreen ? () => JSON.stringify(ctx.onScreen?.list()) : undefined);
  return [
    () => stream.close(),
    ctx.data.watch("room.live", { thread: id, replies: true }, (v) => ok() && live(v)),
    ...(h.guest ? [] : [ctx.data.watch("room.crew", { thread: id }, crew)]),
    ...(h.guest
      ? []
      : [
          ctx.data.watch("room.work", { thread: id }, (v) => {
            if (!ok()) return;
            const w = truthOf(v);
            if (!w) return;
            noteAway(false);
            h.work?.(w);
          }),
        ]),
    ctx.data.watch("room.thread", { thread: id }, (v) => ok() && (isShut(v) ? h.shut() : h.view(v))),
    ctx.data.watch(list.name, list.input, (v) => ok() && Array.isArray(v) && h.threads(v)),
    () => {
      stopped = true;
      cancel();
      still();
    },
  ];
}
