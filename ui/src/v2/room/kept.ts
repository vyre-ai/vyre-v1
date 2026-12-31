// What an agent saved to memory while it wrote a reply: a small mark beside the reply's name, which opens to each thing it saved with an Undo.
import type { SurfaceData } from "../surface.ts";
import type { KeptFact, Message } from "./queries.ts";
import { icon, type RoomState } from "./view.ts";
import { h, type VNode } from "./vnode.ts";

type Said = Extract<Message, { k: "m" }>;
export interface Span { from: number; to: number }

const SAVES = /(^|[._])memory[._]remember$/;
/** Memory writes the fact inside the step; the clocks of the step and the fact are read a moment apart. */
const SLACK = 2000;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** When the reply's steps saved something: from the first such step to the end of the reply. */
export function savedDuring(row: { createdAt: number; blocks?: readonly { type: string; data?: unknown }[] }): Span | null {
  const calls = (row.blocks ?? []).filter((b) => b.type === "tool_call").map((b) => obj(b.data));
  const at = calls.filter((c) => SAVES.test(String(c["name"]))).map((c) => c["at"]).filter((x): x is number => typeof x === "number");
  return at.length ? { from: Math.min(...at) - SLACK, to: row.createdAt + SLACK } : null;
}

/** The facts of one reply. A fact that names another chat was saved there, however close in time. */
export const factsIn = (span: Span, thread: string, facts: readonly KeptFact[]): KeptFact[] =>
  facts.filter((f) => f.at >= span.from && f.at <= span.to && (!f.thread || f.thread === thread));

const saves = (m: Message): m is Said & { saved: Span } => m.k === "m" && m.saved !== undefined;

/** Reads what the replies on screen saved, once per reply. Only the person's own facts come back, so nobody else sees the mark. A failed read is tried again with the next one. */
export async function readKept(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const v = state.view;
  if (!v) return;
  const kept = (state.keptFacts ??= {});
  const fresh = v.messages.filter(saves).filter((m) => !kept[m.id]);
  if (!fresh.length) return;
  for (const m of fresh) kept[m.id] = [];
  try {
    const facts = (await data.get("room.kept", {})) as KeptFact[];
    for (const m of fresh) kept[m.id] = factsIn(m.saved, v.thread.id, facts);
  } catch {
    for (const m of fresh) delete kept[m.id];
    return;
  }
  if (state.view?.thread.id === v.thread.id) redraw();
}

/** Takes one fact back out of memory. It stays in the opened list as removed, so the press is seen. */
export async function undoKept(data: SurfaceData, state: RoomState, id: string): Promise<void> {
  const fact = Object.values(state.keptFacts ?? {}).flat().find((f) => f.id === id);
  if (!fact || fact.gone) return;
  fact.gone = true;
  try {
    await data.act("room.unkeep", { id });
  } catch {
    delete fact.gone;
    state.notice = "That could not be taken out of memory. Try again.";
  }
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
