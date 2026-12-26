// How full a chat is, and making room in it (engine.usage.get, engine.compact). Nothing shows until it is nearly full.
import type { SurfaceData } from "../surface.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";
import type { RoomState } from "./view.ts";

const NEARLY = 70;

export const nearlyFull = (s: RoomState): number | null => (typeof s.full === "number" && s.full >= NEARLY ? s.full : null);

/** Not waited for: the chat is there first. */
export async function readFull(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead;
  if (!thread || !agent || state.guest || state.composer?.to) return;
  const got = (await data.get("room.full", { thread, agent }).catch(() => null)) as { pct: number } | null;
  // another chat or agent was picked while this was on its way
  if (state.view?.thread.id !== thread || state.composer?.lead !== agent) return;
  const pct = got?.pct ?? null;
  if (pct === (state.full ?? null)) return;
  state.full = pct;
  redraw();
}

/** What to keep is written about one chat: it stays with that chat. */
const keptFor = (thread: string): string => `keep:${thread}`;

export async function compactNow(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  if (!thread) return;
  const running = (state.compacting ??= new Set());
  // once at a time for one chat: a second press asks for nothing
  if (running.has(thread)) return;
  running.add(thread);
  const keep = (state.typed?.[keptFor(thread)] ?? "").trim();
  state.pop = null;
  redraw();
  try {
    await data.act("room.compact", { thread, agent: state.composer?.lead ?? "", ...(keep ? { keep } : {}) });
  } finally {
    running.delete(thread);
    redraw();
  }
  // the words stay in the box when it was refused, and are cleared once it has been done, unless more was typed meanwhile
  if (state.typed && (state.typed[keptFor(thread)] ?? "").trim() === keep) delete state.typed[keptFor(thread)];
  await readFull(data, state, redraw);
}

/** Said above the box for as long as it takes, since the menu it was pressed in is gone. */
export const compactingLine = (s: RoomState): VNode | null => (s.view && s.compacting?.has(s.view.thread.id) ? h("p", { cls: "rm-compacting", attrs: { role: "status" } }, "Compacting this chat\u2026") : null);

export function fullBlock(s: RoomState): VNode | null {
  const pct = nearlyFull(s);
  if (pct === null) return null;
  return h(
    "div",
    { cls: "rm-full" },
    h("p", null, `This chat is ${pct}% full`),
    h("input", { cls: "rm-keep", data: { own: keptFor(s.view!.thread.id) }, attrs: { type: "text", id: "rm-keep", value: s.typed?.[keptFor(s.view!.thread.id)] ?? "", placeholder: "What should it keep?", "aria-label": "What should it keep?", autocomplete: "off" } }),
    h("button", { cls: "opt", act: "compact", attrs: { type: "button", role: "menuitem" } }, "Compact"),
  );
}
