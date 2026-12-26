// The goals of a chat in the room: paused or running, still a draft, and the lines and buttons that say so.
import { pauseLine, type PauseState } from "../pause.ts";
import { DRAFT_LINE, draftStrip, goalsIn, noteDraft, startAllows } from "../start.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { ThreadView } from "./queries.ts";
import { firstName, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";

export interface RoomGoals {
  /** follows the goals this chat is about */
  read(v: ThreadView | null): void;
  again(id: string): Promise<void>;
  start(id: string): Promise<void>;
  stop(): void;
}

export function createGoals(ctx: SurfaceCtx, state: RoomState, own: string, repaint: () => void, alive: () => boolean): RoomGoals {
  const off = new Map<string, () => void>();
  const starting = new Set<string>();
  const take = (id: string, v: unknown): void => {
    if (!alive()) return;
    const p = (v as PauseState | null) ?? null;
    if (id === own && state.project) state.pause = p;
    state.drafts = noteDraft(state.drafts ?? {}, id, p);
    repaint();
  };
  const read = (id: string): Promise<void> => ctx.data.get("room.pause", { project: id }).then((v) => take(id, v), () => undefined);
  return {
    read(v) {
      for (const id of goalsIn(own, v?.messages ?? [])) {
        if (off.has(id)) continue;
        // not waited for: the chat shows without it, and what is no goal simply has no button
        off.set(id, ctx.data.watch("room.pause", { project: id }, (x) => take(id, x)));
        void read(id);
      }
    },
    again: read,
    async start(id) {
      if (!id || starting.has(id)) return;
      starting.add(id);
      try {
        await ctx.data.act("room.goal.start", { id });
        await read(id);
      } finally {
        starting.delete(id);
      }
    },
    stop() {
      for (const u of off.values()) u();
      off.clear();
    },
  };
}

const startButton = (id: string, cls: string): VNode => h("button", { cls, act: "goal-start", data: { id }, attrs: { type: "button" } }, "Start");

const allowsLine = (words: string[]): VNode | null => (words.length ? h("span", { cls: "rm-allows" }, startAllows(words)) : null);

/** Under the message that wrote a goal: Start while it is a draft, and the way to its page. */
export function goalButtons(s: RoomState, id: string): VNode {
  const start = s.drafts?.[id] ?? false;
  return h("div", { cls: "rm-goal" }, start ? allowsLine(start) : null, start ? startButton(id, "undo") : null, h("button", { cls: start ? "rm-hud" : "undo", act: "goal", data: { id }, attrs: { type: "button" } }, "Open goal"));
}

/** Above the message box: this is a draft. */
export function draftView(s: RoomState, own: string): VNode | null {
  const d = draftStrip(own, s.drafts ?? {}, s.view?.messages ?? []);
  return d ? h("div", { cls: "rm-paused", attrs: { role: "status" } }, h("span", null, DRAFT_LINE), d.start ? allowsLine(d.start) : null, d.start ? startButton(d.id, "rm-hud") : null) : null;
}

export function pausedView(s: RoomState): VNode | null {
  const p = s.pause;
  if (!p?.paused) return null;
  return h(
    "div",
    { cls: "rm-paused", attrs: { role: "status" } },
    h("span", null, pauseLine(p, (id) => firstName(s, id), s.me, s.now ?? 0)),
    p.may && !p.budget ? h("button", { cls: "rm-hud", act: "resume", attrs: { type: "button" } }, "Carry on") : null,
    p.raise && s.project ? h("button", { cls: "rm-hud", act: "goal", data: { id: s.project.id, view: "budget" }, attrs: { type: "button" } }, "Raise the budget") : null,
  );
}
