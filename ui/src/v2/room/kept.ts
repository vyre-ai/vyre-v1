// What an agent saved to memory while it wrote a reply: a small mark beside the reply's name, which opens to each thing it saved with an Undo. In a chat other people share it is a quiet line of its own, for everyone there.
import type { SurfaceData } from "../surface.ts";
import { fillKept, takeBack } from "./kept-read.ts";
import { icon, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";

/** Reads what the messages on screen saved (./kept-read.ts). */
export async function readKept(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const v = state.view;
  if (v && (await fillKept(data, (state.keptFacts ??= {}), v.thread.id, v.messages)) && state.view?.thread.id === v.thread.id) redraw();
}

export async function undoKept(data: SurfaceData, state: RoomState, id: string): Promise<void> {
  const wrong = await takeBack(data, state.keptFacts ?? {}, id);
  if (wrong) state.notice = wrong;
}

const keyOf = (id: string): string => "kept:" + id;

export function keptMark(s: RoomState, id: string): VNode | null {
  if (!s.keptFacts?.[id]?.length) return null;
  const open = !!s.openNotes[keyOf(id)];
  return h("button", { cls: "rm-kept" + (open ? " on" : ""), act: "note", data: { id: keyOf(id) }, attrs: { type: "button", "aria-expanded": String(open), "aria-label": "Saved to memory", title: "Saved to memory" } }, icon("kept"));
}

export function keptList(s: RoomState, id: string): VNode | null {
  const facts = s.keptFacts?.[id] ?? [];
  if (!facts.length || !s.openNotes[keyOf(id)]) return null;
  return h("ul", { cls: "rm-keptl", attrs: { "aria-label": "Saved to memory" } }, facts.map((f) =>
    h("li", f.gone ? { cls: "gone" } : null, h("span", null, f.text), f.gone ? h("small", { attrs: { role: "status" } }, "Removed") : h("button", { cls: "undo", act: "unkeep", data: { id: f.id }, attrs: { type: "button" } }, "Undo"))));
}

/** Vyre's line in a shared chat: pressed, it shows the words and Undo. */
export function keptLine(s: RoomState, id: string): VNode {
  return h("div", { cls: "rm-keptn", data: { mk: id } }, h("button", { cls: "ref", act: "note", data: { id: keyOf(id) }, attrs: { type: "button", "aria-expanded": String(!!s.openNotes[keyOf(id)]) } }, icon("kept"), h("em", null, "Saved to memory")), keptList(s, id));
}
